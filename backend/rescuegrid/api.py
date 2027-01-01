"""HTTP and WebSocket API."""


import asyncio
import base64
import hashlib
import json
import logging
import re
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlparse

import numpy as np
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import priority, report
from .auth import RIGHTS, Auth, AuthError, TooManyAttempts, can
from .config import Settings
from .drones import SurveyRequest, simulate
from .live import Engine, ExternalPositions, Hub, snapshot
from .ops import EVENT_START, HOURS, Conflict, NotFound, Operations
from .planner import PlanError
from .satellite import CREDIT, SCENES
from .store import Store
from .vision.camera import TelemetryError
from .vision.detector import ModelMissing
from .vision.pipeline import FootageError

log = logging.getLogger("rescuegrid")
COOKIE = "rescuegrid_session"
VIDEO_TYPES = {".mp4", ".webm", ".mov", ".m4v"}


class Login(BaseModel):
    username: str = Field(max_length=40)
    password: str = Field(max_length=200)


class Clock(BaseModel):
    hour: float | None = Field(None, ge=0, le=HOURS - 1)
    running: bool | None = None
    speed: float | None = Field(None, ge=1, le=600)


class Peak(BaseModel):
    peak_stage: float = Field(ge=2, le=9)


class Review(BaseModel):
    decision: Literal["confirm", "reject"]
    people: int = Field(1, ge=1, le=200)
    exposure: str = "in_water"
    vulnerability: str = "none"
    note: str = Field("", max_length=500)
    x: float | None = None
    y: float | None = None
    join: int | None = None
    same_people: bool = False


class Report(BaseModel):
    x: float
    y: float
    people: int = Field(ge=1, le=200)
    exposure: str = "in_water"
    vulnerability: str = "none"
    note: str = Field("", max_length=500)


class RouteAsk(BaseModel):
    x1: float
    y1: float
    x2: float
    y2: float
    mode: Literal["vehicle", "boat"]
    stage: float | None = Field(None, ge=0, le=12)


class Decision(BaseModel):
    approve: bool
    plan_hash: str = Field(min_length=64, max_length=64)
    note: str = Field("", max_length=500)


class Note(BaseModel):
    note: str = Field("", max_length=500)


class Survey(BaseModel):
    x: float
    y: float
    width: float = Field(ge=100, le=3000)
    height: float = Field(ge=100, le=3000)
    base_x: float
    base_y: float
    drones: int = Field(3, ge=1, le=6)
    altitude: float = Field(60, ge=30, le=120)
    seed: int = Field(1, ge=0, le=2**31)
    wind: float = Field(3, ge=0, le=7)

    def request(self) -> SurveyRequest:
        return SurveyRequest(self.x, self.y, self.width, self.height, (self.base_x, self.base_y), self.drones,
                             self.altitude, 0.2, self.seed, self.wind)


class Reserve(BaseModel):
    """Teams the operator keeps back in this round."""

    reserve: list[str] = Field(default_factory=list, max_length=20)


class Message(BaseModel):
    audience: str = Field(max_length=20)
    channel: str = Field(max_length=20)
    body: str = Field(max_length=600)
    x: float | None = None
    y: float | None = None
    radius: float | None = None


class MessageDecision(BaseModel):
    approve: bool


class NewUser(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=10, max_length=200)
    role: Literal["observer", "operator", "commander", "admin"]


def inline_script_hashes(index: Path) -> str:
    """CSP hashes for the inline scripts that the Next.js export contains."""
    if not index.exists():
        return ""
    out = []
    for body in re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", index.read_text(), re.S):
        out.append(f"'sha256-{base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()}'")
    return " ".join(sorted(set(out)))


def page_policies(folder: Path) -> dict[str, str]:
    """Script hashes for every exported page, by the path it is served at."""
    out = {}
    for page in sorted(folder.rglob("*.html")) if folder.exists() else []:
        path = "/" + page.relative_to(folder).as_posix()
        out[path] = inline_script_hashes(page)
        if page.name == "index.html":
            out[path.removesuffix("index.html")] = out[path]
    return out


def create_app(cfg: Settings | None = None) -> FastAPI:
    cfg = cfg or Settings()
    cfg.data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store = Store(cfg.data_dir / "rescuegrid.db")
        auth = Auth(store, cfg.session_hours)
        fresh = auth.bootstrap(cfg.demo_password)
        if fresh and not cfg.demo_password:
            path = cfg.data_dir / "initial-credentials.txt"
            path.touch(mode=0o600)
            path.write_text("".join(f"{u}: {p}\n" for u, p in fresh.items()))
            print(f"\nDemo accounts created (shown once, also saved in {path}):")
            for u, p in fresh.items():
                print(f"  {u:<10} {p}")
            print(flush=True)
        ops = Operations(cfg, store)
        hub, external = Hub(), ExternalPositions()
        hub.bind(asyncio.get_running_loop())
        ops.notify = hub.send_threadsafe
        engine = Engine(ops, hub, external)
        ingest = None
        if cfg.mqtt_host:
            from .mqtt import MqttIngest

            ingest = MqttIngest(ops.world, {t["id"] for t in ops.teams()}, external, cfg.mqtt_host, cfg.mqtt_port,
                                cfg.mqtt_user, cfg.mqtt_password, cfg.mqtt_tls)
            ingest.start()
        app.state.ops, app.state.auth, app.state.hub = ops, auth, hub
        app.state.external, app.state.ingest = external, ingest
        app.state.city = _city(ops)
        task = asyncio.create_task(engine.run())
        try:
            yield
        finally:
            ops.stopping.set()
            engine.stop()
            hub.close()
            await task
            if ingest:
                ingest.stop()
            # The clip worker checks ``stopping`` after every sampled frame.
            await asyncio.to_thread(ops._job.acquire, timeout=15)
            store.close()
            log.info("state saved, shutdown complete")

    app = FastAPI(title="RescueGrid (simulation)", version="1.0.0", lifespan=lifespan, docs_url=None, redoc_url=None)
    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=cfg.allowed_hosts)
    csp = ("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; "
           "media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
           "form-action 'self'; script-src 'self' ")
    pages = page_policies(cfg.static_dir)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get("x-rescuegrid") != "1":
            # A cross-site form cannot set a custom header, so this blocks CSRF.
            return JSONResponse({"detail": "missing X-RescueGrid header"}, 403)
        if "transfer-encoding" in request.headers:
            return JSONResponse({"detail": "a Content-Length header is required"}, 411)
        length = request.headers.get("content-length", "0")
        limit = (cfg.max_upload_mb + 5) << 20 if request.url.path == "/api/clips" else 1 << 20
        if not length.isdigit() or int(length) > limit:
            return JSONResponse({"detail": "request too large"}, 413)
        if int(length) > 1 << 20 and not request.app.state.auth.user(request.cookies.get(COOKIE)):
            # The framework reads a form before it runs the route's own check.
            return JSONResponse({"detail": "sign in first"}, 401)
        r = await call_next(request)
        hashes = pages.get(request.url.path) or (pages.get("/404.html", "") if r.status_code == 404 else "")
        r.headers.setdefault("Content-Security-Policy", csp + hashes)
        r.headers["X-Content-Type-Options"] = "nosniff"
        r.headers["Referrer-Policy"] = "same-origin"
        if request.url.path.startswith("/api/"):
            r.headers.setdefault("Cache-Control", "no-store")
        return r

    def handler(status: int):
        async def respond(_request, exc):
            return JSONResponse({"detail": str(exc)}, status)

        return respond

    for exc, status in ((Conflict, 409), (NotFound, 404), (PlanError, 422), (TelemetryError, 422), (FootageError, 422),
                        (ModelMissing, 503), (ValueError, 422)):
        app.add_exception_handler(exc, handler(status))

    def ops_(request: Request) -> Operations:
        return request.app.state.ops

    def need(right: str):
        def check(request: Request) -> dict:
            user = request.app.state.auth.user(request.cookies.get(COOKIE))
            if not user:
                raise HTTPException(401, "sign in first")
            if not can(user["role"], right):
                raise HTTPException(403, f"the {user['role']} role may not do this")
            return user

        return check

    Ops = Annotated[Operations, Depends(ops_)]
    Viewer = Annotated[dict, Depends(need("view"))]
    Verifier = Annotated[dict, Depends(need("verify"))]
    PlannerUser = Annotated[dict, Depends(need("plan"))]
    Starter = Annotated[dict, Depends(need("start"))]
    Approver = Annotated[dict, Depends(need("approve"))]
    Configurer = Annotated[dict, Depends(need("configure"))]
    UserAdmin = Annotated[dict, Depends(need("users"))]

    def changed(request: Request, what: str) -> None:
        request.app.state.hub.send_threadsafe({"type": "refresh", "what": what})

    # -- health and session ----------------------------------------------
    @app.get("/healthz")
    def healthz(ops: Ops):
        ops.store.one("SELECT 1")
        return {"status": "ok", "simulation": True, "model_present": (cfg.model_dir / f"{cfg.model}.onnx").exists()}

    @app.post("/api/login")
    def login(body: Login, request: Request, response: Response):
        auth: Auth = request.app.state.auth
        try:
            token = auth.login(body.username, body.password, request.client.host if request.client else "?")
        except TooManyAttempts as e:
            raise HTTPException(429, str(e)) from None
        except AuthError as e:
            raise HTTPException(401, str(e)) from None
        response.set_cookie(COOKIE, token, httponly=True, samesite="strict", secure=cfg.secure_cookie,
                            max_age=int(cfg.session_hours * 3600), path="/")
        return _me(auth.user(token))

    @app.post("/api/logout")
    def logout(request: Request, response: Response):
        if token := request.cookies.get(COOKIE):
            request.app.state.auth.logout(token)
        response.delete_cookie(COOKIE, path="/")
        return {"ok": True}

    @app.get("/api/me")
    def me(user: Viewer):
        return _me(user)

    # -- world -----------------------------------------------------------
    @app.get("/api/world")
    def world(ops: Ops, _: Viewer):
        f, w = ops.world.frame, ops.world
        return {
            "width": f.width, "height": f.height, "rows": w.rows, "cols": w.cols, "cell": 30,
            "hours": HOURS, "start": EVENT_START, "osm_timestamp": w.osm_timestamp,
            "corner": f.to_latlon(0, 0), "far_corner": f.to_latlon(f.width, f.height),
            "credits": [w.attribution, ops.meteo_credit, "Elevation: Copernicus DEM GLO-30, (c) DLR / Airbus, provided "
                        "under COPERNICUS by the European Union and ESA", CREDIT],
            "scenes": SCENES,
        }

    @app.get("/api/world/city.json")
    def city(request: Request, _: Viewer):
        return Response(request.app.state.city, media_type="application/json", headers={"Cache-Control": "private, max-age=3600"})

    @app.get("/api/world/grid.bin")
    def grid(ops: Ops, _: Viewer):
        """Float32 rasters, row 0 in the north: ground, hand, fill_stage, river_z."""
        g = np.stack([ops.world.ground, ops.flood.hand, ops.flood.fill_stage, ops.flood.river_z]).astype("<f4")
        return Response(g.tobytes(), media_type="application/octet-stream", headers={"Cache-Control": "private, max-age=3600"})

    @app.get("/api/satellite/{layer}.png")
    def satellite_png(layer: str, ops: Ops, _: Viewer):
        try:
            return Response(ops.satellite.png(layer), media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})
        except KeyError:
            raise HTTPException(404, "no such layer") from None

    @app.get("/api/satellite")
    def satellite(ops: Ops, _: Viewer):
        now = round(ops.stage(), 2)
        return {"scenes": SCENES, "credit": CREDIT, "ndwi_threshold": round(ops.satellite.ndwi_threshold, 3),
                "permanent_water_km2": round(float(ops.satellite.water_mask.sum()) * 1e-4, 2),
                "comparison": [ops.satellite.compare(ops.flood, s) for s in sorted({2, 4, 6, 8, now})]}

    @app.get("/api/forecast")
    def forecast(ops: Ops, _: Viewer):
        return ops.forecast()

    # -- scenario ----------------------------------------------------------
    @app.get("/api/state")
    def state(request: Request, ops: Ops, _: Viewer):
        s = snapshot(ops, request.app.state.external)
        ing = request.app.state.ingest
        s |= {
            "peak_stage": ops.store.get("peak_stage"), "stages": ops.hydro.stages.round(3).tolist(),
            "rain": list(ops.hydro.rain), "flood": ops.flood.summary(ops.stage()),
            "planning_stage": round(ops.planning_stage(), 2), "weights": ops.store.get("weights"),
            "weight_help": priority.DESCRIPTIONS, "exercise": ops.store.get("exercise")["n"],
            "mqtt": {"connected": ing.connected, "accepted": ing.accepted, "rejected": ing.rejected} if ing else None,
        }
        return s

    @app.post("/api/clock")
    def clock(body: Clock, request: Request, ops: Ops, user: PlannerUser):
        ops.set_clock(user["username"], body.hour, body.running, body.speed)
        changed(request, "all")
        return {"ok": True}

    @app.post("/api/scenario")
    def scenario(body: Peak, request: Request, ops: Ops, user: Configurer):
        ops.set_peak(user["username"], body.peak_stage)
        changed(request, "all")
        return {"ok": True}

    @app.get("/api/flood/series")
    def flood_series(ops: Ops, _: Viewer):
        return ops.flood_series()

    @app.post("/api/exercise", status_code=201)
    def new_exercise(request: Request, ops: Ops, user: Configurer):
        n = ops.new_exercise(user["username"])
        changed(request, "all")
        return {"exercise": n}

    @app.put("/api/weights")
    def weights(body: dict[str, float], request: Request, ops: Ops, user: Configurer):
        out = ops.set_weights(user["username"], body)
        changed(request, "all")
        return out

    # -- footage and verification ------------------------------------------
    @app.get("/api/clips")
    def clips(ops: Ops, _: Viewer):
        rows = ops.store.all("SELECT id,title,kind,credit,hour,stage,status,stats,error,telemetry IS NOT NULL AS located "
                             "FROM clips ORDER BY id")
        for r in rows:
            r["progress"] = ops.progress.get(r["id"])
        return rows

    @app.post("/api/clips", status_code=201)
    async def upload(request: Request, ops: Ops, user: Verifier, video: Annotated[UploadFile, File()],
                     title: Annotated[str, Form(max_length=120)], telemetry: Annotated[UploadFile | None, File()] = None):
        ext = Path(video.filename or "").suffix.lower()
        if ext not in VIDEO_TYPES:
            raise HTTPException(415, f"use one of {', '.join(sorted(VIDEO_TYPES))}")
        if not ops.free_space_ok():
            raise HTTPException(507, "less than 1 GB of disk space is free")
        # The stored name is random, so the client's file name never reaches the disk.
        stem = ops.upload_dir() / secrets.token_hex(12)
        vpath, tpath = stem.with_suffix(ext), stem.with_suffix(".json")
        try:
            await _save(video, vpath, cfg.max_upload_mb << 20)
            if telemetry:
                await _save(telemetry, tpath, 4 << 20)
            cid = await asyncio.to_thread(ops.add_clip, user["username"], title.strip() or "Untitled", vpath,
                                          tpath if telemetry else None)
        except BaseException:
            vpath.unlink(missing_ok=True)
            tpath.unlink(missing_ok=True)
            raise
        changed(request, "clips")
        return {"id": cid}

    @app.get("/api/clips/{cid}/video")
    def video(cid: int, ops: Ops, _: Viewer):
        c = ops.store.one("SELECT video FROM clips WHERE id=?", (cid,))
        path = ops.media(c["video"]) if c else None
        if not path or not path.exists():
            raise HTTPException(404, "no such clip")
        kind = {".webm": "video/webm", ".mov": "video/quicktime"}.get(path.suffix, "video/mp4")
        return FileResponse(path, media_type=kind, headers={"Cache-Control": "private, max-age=600"})

    @app.post("/api/clips/{cid}/process", status_code=202)
    def process_clip(cid: int, request: Request, ops: Ops, user: Verifier):
        ops.start_processing(user["username"], cid)
        changed(request, "clips")
        return {"ok": True}

    @app.get("/api/detections")
    def detections(ops: Ops, _: Viewer, clip: int | None = None):
        rows = ops.store.all(
            "SELECT id,clip_id,score,mean_score,sightings,t_first,t_last,t_best,box,trail,x,y,radius95,location_source,"
            "water_depth,status,reviewed_by,reviewed_at,note,incident_id FROM detections WHERE ?1 IS NULL OR clip_id=?1 "
            "ORDER BY status='pending' DESC, score DESC", (clip,))
        for r in rows:
            if r["x"] is not None:
                r["lat"], r["lon"] = (round(v, 6) for v in ops.world.frame.to_latlon(r["x"], r["y"]))
        return rows

    @app.get("/api/detections/{did}/crop.jpg")
    def crop(did: int, ops: Ops, _: Viewer):
        d = ops.store.one("SELECT crop FROM detections WHERE id=?", (did,))
        if not d:
            raise HTTPException(404, "no such detection")
        return Response(d["crop"], media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})

    @app.post("/api/detections/{did}/review")
    def review(did: int, body: Review, request: Request, ops: Ops, user: Verifier):
        loc = (body.x, body.y) if body.x is not None and body.y is not None else None
        out = ops.review(user["username"], did, body.decision, body.people, body.exposure, body.vulnerability, body.note,
                         loc, body.join, body.same_people)
        changed(request, "incidents")
        return out

    @app.get("/api/incidents")
    def incidents(ops: Ops, _: Viewer):
        return ops.incidents()

    @app.post("/api/incidents", status_code=201)
    def add_incident(body: Report, request: Request, ops: Ops, user: Verifier):
        iid = ops.report_incident(user["username"], body.x, body.y, body.people, body.exposure, body.vulnerability, body.note)
        changed(request, "incidents")
        return {"id": iid}

    @app.post("/api/incidents/{iid}/close")
    def close_incident(iid: int, body: Note, request: Request, ops: Ops, user: Verifier):
        ops.close_incident(user["username"], iid, body.note)
        changed(request, "incidents")
        return {"ok": True}

    # -- planning ----------------------------------------------------------
    @app.post("/api/route")
    def route(body: RouteAsk, ops: Ops, _: Viewer):
        f = ops.world.frame
        if not (f.contains(body.x1, body.y1) and f.contains(body.x2, body.y2)):
            raise HTTPException(422, "both points must be inside the mapped area")
        stage = ops.planning_stage() if body.stage is None else body.stage
        a, b = (body.x1, body.y1), (body.x2, body.y2)
        r = ops.planner.route(body.mode, stage, a, b, "astar")
        d = ops.planner.route(body.mode, stage, a, b, "dijkstra")
        r.pop("edges")
        return r | {"stage": round(stage, 2), "dijkstra": {"seconds": d["seconds"], "expanded": d["expanded"]}}

    @app.post("/api/plans/preview")
    def preview(ops: Ops, _: PlannerUser, body: Reserve | None = None):
        return ops.preview(body.reserve if body else ())

    @app.post("/api/plans/submit", status_code=201)
    def submit(request: Request, ops: Ops, user: PlannerUser, body: Reserve | None = None):
        ids = ops.submit_plans(user["username"], body.reserve if body else ())
        changed(request, "missions")
        return {"missions": ids}

    @app.post("/api/surveys/preview")
    def survey_preview(body: Survey, _: PlannerUser):
        return simulate(body.request())

    @app.post("/api/surveys", status_code=201)
    def survey(body: Survey, request: Request, ops: Ops, user: PlannerUser):
        mid = ops.submit_survey(user["username"], body.request())
        changed(request, "missions")
        return {"mission": mid}

    @app.get("/api/teams")
    def teams(ops: Ops, _: Viewer):
        return ops.teams()

    @app.get("/api/missions")
    def missions(ops: Ops, _: Viewer):
        rows = ops.store.all("SELECT * FROM missions ORDER BY id DESC")
        for m in rows:
            for leg in m["plan"].get("legs", []):
                leg.pop("edges", None)
        return rows

    @app.post("/api/missions/{mid}/decision")
    def decide(mid: int, body: Decision, request: Request, ops: Ops, user: Approver):
        ops.decide(user["username"], mid, body.approve, body.plan_hash, body.note)
        changed(request, "missions")
        return {"ok": True}

    @app.post("/api/missions/{mid}/start")
    def start(mid: int, request: Request, ops: Ops, user: Starter):
        ops.start(user["username"], mid)
        changed(request, "missions")
        return {"ok": True}

    @app.post("/api/missions/{mid}/stop")
    def stop(mid: int, body: Note, request: Request, ops: Ops, user: Starter):
        ops.stop(user["username"], mid, body.note)
        changed(request, "missions")
        return {"ok": True}

    # -- messages: drafted and approved here, never sent ----------------------
    @app.get("/api/messages")
    def messages(ops: Ops, _: Viewer):
        return ops.messages()

    @app.post("/api/messages", status_code=201)
    def draft_message(body: Message, request: Request, ops: Ops, user: PlannerUser):
        area = (body.x, body.y, body.radius) if None not in (body.x, body.y, body.radius) else None
        mid = ops.draft_message(user["username"], body.audience, body.channel, body.body, area)
        changed(request, "messages")
        return {"id": mid}

    @app.post("/api/messages/{mid}/decision")
    def decide_message(mid: int, body: MessageDecision, request: Request, ops: Ops, user: PlannerUser):
        if body.approve and not can(user["role"], "approve"):
            raise HTTPException(403, f"the {user['role']} role may not do this")
        ops.decide_message(user["username"], mid, body.approve)
        changed(request, "messages")
        return {"ok": True, "sent": False}

    # -- records -------------------------------------------------------------
    @app.get("/api/history")
    def history(ops: Ops, _: Viewer):
        return ops.history()

    @app.get("/api/audit")
    def audit(ops: Ops, _: Viewer, limit: int = 100):
        rows = ops.store.all("SELECT seq,at,actor,action,subject,detail FROM audit ORDER BY seq DESC LIMIT ?", (max(1, min(limit, 500)),))
        return {"intact": ops.store.verify_audit(), "entries": rows}

    @app.get("/api/report.html")
    def report_html(ops: Ops, _: Viewer):
        return HTMLResponse(report.html(ops), headers={
            "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'"})

    @app.get("/api/report.pdf")
    def report_pdf(ops: Ops, _: Viewer):
        return Response(report.pdf(ops), media_type="application/pdf",
                        headers={"Content-Disposition": 'attachment; filename="rescuegrid-report-SIMULATION.pdf"'})

    @app.get("/api/users")
    def users(ops: Ops, _: UserAdmin):
        return ops.store.all("SELECT username, role, disabled FROM users ORDER BY username")

    @app.post("/api/users", status_code=201)
    def add_user(body: NewUser, request: Request, user: UserAdmin):
        request.app.state.auth.create(body.username, body.password, body.role, user["username"])
        return {"ok": True}

    @app.post("/api/users/{name}/disable")
    def disable_user(name: str, request: Request, user: UserAdmin):
        if name.lower() == user["username"].lower():
            raise HTTPException(409, "you cannot disable your own account")
        request.app.state.auth.disable(name, user["username"])
        return {"ok": True}

    # -- live ------------------------------------------------------------------
    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        origin = sock.headers.get("origin")
        if origin and urlparse(origin).netloc != sock.headers.get("host"):
            await sock.close(4403)
            return
        auth: Auth = sock.app.state.auth
        token = sock.cookies.get(COOKIE)
        if not await asyncio.to_thread(auth.user, token):
            await sock.close(4401)
            return
        await sock.accept()
        hub: Hub = sock.app.state.hub
        q = hub.join()

        async def drain():
            while True:  # clients send nothing; this only notices disconnects
                await sock.receive_text()

        reader = asyncio.create_task(drain())
        try:
            while True:
                getter = asyncio.create_task(q.get())
                done, _ = await asyncio.wait({getter, reader}, return_when=asyncio.FIRST_COMPLETED)
                if getter not in done:
                    getter.cancel()
                    break
                msg = getter.result()
                if msg is None:
                    await sock.close(1012)
                    break
                await sock.send_text(msg)
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            hub.leave(q)
            reader.cancel()
            await asyncio.gather(reader, return_exceptions=True)

    if cfg.static_dir.exists():
        app.mount("/", StaticFiles(directory=cfg.static_dir, html=True), name="ui")
    else:
        @app.get("/")
        def no_ui():
            return HTMLResponse("<p>RescueGrid API (simulation). Build the dashboard: "
                                "<code>cd frontend && npm ci && npm run build</code></p>")

    return app


def _me(user: dict) -> dict:
    return {"username": user["username"], "role": user["role"], "rights": sorted(RIGHTS[user["role"]])}


async def _save(src: UploadFile, dst: Path, limit: int) -> None:
    size = 0
    with dst.open("wb") as f:
        while chunk := await src.read(1 << 20):
            size += len(chunk)
            if size > limit:
                raise HTTPException(413, f"file is larger than {limit >> 20} MB")
            f.write(chunk)


def _city(ops: Operations) -> bytes:
    """Vector layers for the 3D map, with base heights added."""
    w = ops.world
    return json.dumps({
        "attribution": w.attribution,
        "buildings": [{**b, "z": round(float(np.median(w.ground_at(*np.asarray(b["p"], float).T))), 1)} for b in w.buildings],
        "roads": [{"p": p.round(1).tolist(), "s": round(float(s) * 3.6), "b": bool(b)}
                  for p, s, b in zip(w.roads.pts, w.roads.speed, w.roads.bridge)],
        "pois": w.pois, "rivers": w.rivers, "ponds": w.ponds, "parks": w.parks,
    }, separators=(",", ":")).encode()
