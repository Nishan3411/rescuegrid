"""Operations service: every rule about who may change what, and when."""

from __future__ import annotations

import json
import logging
import shutil
import threading
from collections.abc import Iterable
from dataclasses import asdict
from pathlib import Path

import numpy as np

from . import drones, priority
from .config import Settings
from .flood import FloodModel, Hydrograph
from .forecast import Series, run_experiment
from .planner import PlanError, Planner, position_at
from .satellite import Satellite
from .store import Store, now_iso, plan_digest
from .vision.camera import TelemetryError
from .vision.detector import PersonDetector
from .vision.pipeline import FootageError, load_telemetry, process, video_info
from .world import World

log = logging.getLogger("rescuegrid")
HOURS = 144
EVENT_START = "2024-08-24T00:00+05:30"


class Conflict(Exception):
    """The request is valid but the current state does not allow it."""


class NotFound(Exception):
    pass


DEMO_TEAMS = [
    # Bases are the two fire stations mapped in OpenStreetMap; crews are invented.
    ("boat-1", "Boat 1", "boat", 8, 2, "Fire station"),
    ("boat-2", "Boat 2", "boat", 6, 2, "Fire station"),
    ("boat-3", "Boat 3", "boat", 8, 2, "Vadiwadi Fire Station"),
    ("truck-1", "Truck 1", "vehicle", 14, 3, "Fire station"),
    ("truck-2", "Truck 2", "vehicle", 14, 3, "Vadiwadi Fire Station"),
]


CHANNELS = {"text": 320, "voice": 600, "radio": 600}
AUDIENCES = ("residents", "teams", "hospitals")
START = {"hour": 62.0, "peak_stage": 6.0, "speed": 60.0, "running": False}
TRACK_S = 20.0  # scenario seconds between two samples of a mission's progress


def _n(count: int, one: str, many: str) -> str:
    return f"{count} {one if count == 1 else many}"


class Operations:
    def __init__(self, cfg: Settings, store: Store):
        self.cfg, self.store = cfg, store
        self.world = World(cfg.world_dir)
        self.flood = FloodModel(self.world)
        self.planner = Planner(self.world, self.flood)
        self.satellite = Satellite(cfg.world_dir / "satellite.npz")
        meteo = json.loads((cfg.world_dir / "meteo.json").read_text())
        self.meteo_credit = meteo["attribution"]
        self._rain = meteo["event_hourly"]["rain_mm"][96:96 + HOURS]
        self.series = Series(meteo["daily"])
        self._forecast: dict | None = None
        self._detector: PersonDetector | None = None
        self._job = threading.Lock()
        self.progress: dict[int, float] = {}
        self.notify = lambda event: None  # replaced by the live hub
        self.stopping = threading.Event()
        self._seed()
        self.hydro = Hydrograph(self._rain, self.store.get("peak_stage"))
        self._series: tuple[float, dict] | None = None
        self._tracked: dict[int, float] = {}
        centres = np.array([np.mean(b["p"], axis=0) for b in self.world.buildings])
        self._building_xy = centres
        cells = [self.world.cell(x, y) for x, y in centres]
        self._building_cells = tuple(np.array(cells).T)

    def log(self, actor: str, action: str, subject: str, **detail) -> None:
        """Audit entry that also says when it happened in scenario time."""
        self.store.audit(actor, action, subject, **detail, at_hour=round(self.hour, 3))

    # -- scenario -------------------------------------------------------
    def _seed(self) -> None:
        s = self.store
        with s.tx():
            for k, v in {"weights": priority.DEFAULT_WEIGHTS, "exercise": {"n": 1, "after": 0}, **START}.items():
                if s.get(k) is None:
                    s.put(k, v)
            if not s.one("SELECT 1 FROM teams LIMIT 1"):
                for tid, name, mode, seats, kits, base in DEMO_TEAMS:
                    b = self._bases()[base]
                    s.run("INSERT INTO teams VALUES(?,?,?,?,?,?,?,?)", (tid, name, mode, seats, kits, base, b["x"], b["y"]))
            # A crash during processing leaves the clip retryable, not stuck.
            s.run("UPDATE clips SET status='failed', error='interrupted by a restart' WHERE status='processing'")
            if not s.one("SELECT 1 FROM clips LIMIT 1"):
                self._seed_clips()

    def _bases(self) -> dict[str, dict]:
        return {p["name"]: p for p in self.world.pois if p["kind"] == "fire_station"}

    def new_exercise(self, actor: str) -> int:
        """Back to the first hour with nothing found and every team at its station.

        Accounts, uploaded clips and the audit log stay. Record numbers start at 1
        again, so the log entry of the reset marks where the new exercise begins.
        """
        if not self._job.acquire(blocking=False):
            raise Conflict("wait until the clip that is being processed has finished")
        try:
            with self.store.tx() as s:
                n = s.get("exercise")["n"] + 1
                for table in ("track", "messages", "detections", "missions", "incidents"):
                    s.run(f"DELETE FROM {table}")
                s.run("UPDATE clips SET status='ready', stats=NULL, error=NULL")
                for name, b in self._bases().items():
                    s.run("UPDATE teams SET x=?, y=? WHERE base_name=?", (b["x"], b["y"], name))
                for k, v in {**START, "weights": priority.DEFAULT_WEIGHTS}.items():
                    s.put(k, v)
                self.log(actor, "exercise.new", "scenario", exercise=n)
                s.put("exercise", {"n": n, "after": s.one("SELECT max(seq) AS seq FROM audit")["seq"]})
            self._tracked.clear()
            self.hydro = Hydrograph(self._rain, START["peak_stage"])
        finally:
            self._job.release()
        return n

    def flood_series(self) -> dict:
        """What the flood does in every hour of the scenario, for the charts."""
        peak = self.store.get("peak_stage")
        if not self._series or self._series[0] != peak:
            stages = self.hydro.stages
            rows = [self.flood.summary(float(s)) for s in stages]
            fill = self.flood.fill_stage[self._building_cells]
            hospitals = [p for p in self.world.pois if p["kind"] in ("hospital", "clinic")]
            wet_h = np.array([self.flood.fill_stage[self.world.cell(p["x"], p["y"])] for p in hospitals])
            self._series = (peak, {
                "stage_m": [r["stage_m"] for r in rows], "flooded_km2": [r["flooded_km2"] for r in rows],
                "mean_depth_m": [r["mean_depth_m"] for r in rows],
                "roads_impassable_km": [r["roads_impassable_km"] for r in rows], "roads_total_km": rows[0]["roads_total_km"],
                "buildings": [int((fill < s).sum()) for s in stages], "buildings_total": len(fill),
                "health": [int((wet_h < s).sum()) for s in stages], "health_total": len(wet_h),
            })
        return self._series[1]

    def _seed_clips(self) -> None:
        d = self.cfg.samples_dir
        tel = json.loads((d / "synthetic_flood.telemetry.json").read_text())
        self.store.run(
            "INSERT INTO clips(title,kind,video,telemetry,credit,hour,stage) VALUES(?,?,?,?,?,?,?)",
            ("Synthetic flight over Vadodara", "synthetic", "samples/synthetic_flood.mp4",
             "samples/synthetic_flood.telemetry.json",
             "Rendered for RescueGrid. Buildings: OpenStreetMap contributors (ODbL). People: cut-outs from COCO "
             "val2017 photographs under CC BY 2.0, listed in samples/synthetic_flood.credits.json.",
             tel["recorded_hour"], tel["water_stage_m"]))
        if (d / "chitravati_rescue.mp4").exists():
            self.store.run(
                "INSERT INTO clips(title,kind,video,credit,hour,stage) VALUES(?,?,?,?,?,?)",
                ("Real rescue footage, Chitravati river, 2021", "real", "samples/chitravati_rescue.mp4",
                 "Indian Air Force, Government of India, via Wikimedia Commons. Government Open Data License - India. "
                 "Trimmed and re-encoded. Not Vadodara: no telemetry exists, so positions must be set by hand.", 62.0, 5.48))

    @property
    def hour(self) -> float:
        return self.store.get("hour")

    def stage(self, hour: float | None = None) -> float:
        return self.hydro.stage(self.hour if hour is None else hour)

    def planning_stage(self) -> float:
        return self.hydro.planning_stage(self.hour)

    def set_clock(self, actor: str, hour: float | None = None, running: bool | None = None, speed: float | None = None):
        with self.store.tx():
            if hour is not None:
                if self.store.one("SELECT 1 FROM missions WHERE status='active' LIMIT 1"):
                    raise Conflict("the clock cannot jump while a mission is under way")
                self.store.put("hour", max(0.0, min(HOURS - 1.0, hour)))
            if running is not None:
                self.store.put("running", running)
            if speed is not None:
                self.store.put("speed", max(1.0, min(600.0, speed)))
            self.log(actor, "clock.set", "scenario", hour=hour, running=running, speed=speed)

    def set_peak(self, actor: str, peak: float) -> None:
        if not 2.0 <= peak <= 9.0:
            raise ValueError("peak stage must be between 2 and 9 m")
        with self.store.tx():
            self.store.put("peak_stage", peak)
            self.log(actor, "scenario.peak", "flood", peak_stage=peak)
        self.hydro = Hydrograph(self._rain, peak)

    # -- messages (drafts only) -----------------------------------------
    def draft_message(self, actor: str, audience: str, channel: str, body: str, area: tuple[float, float, float] | None) -> int:
        """Nothing is sent: there is no connection to a phone network, a siren or a radio."""
        body = body.strip()
        if audience not in AUDIENCES or channel not in CHANNELS:
            raise ValueError("unknown audience or channel")
        if not 10 <= len(body) <= CHANNELS[channel]:
            raise ValueError(f"write between 10 and {CHANNELS[channel]} characters for this channel")
        if area and (not self.world.frame.contains(*area[:2]) or not 100 <= area[2] <= 3000):
            raise ValueError("the area must lie on the map, with a radius between 100 m and 3 km")
        x, y, r = area or (None, None, None)
        with self.store.tx():
            mid = self.store.run(
                "INSERT INTO messages(audience,channel,body,x,y,radius,hour,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (audience, channel, body, x, y, r, self.hour, actor, now_iso()))
            self.log(actor, "message.draft", f"message {mid}", audience=audience, channel=channel)
        return mid

    def decide_message(self, actor: str, mid: int, approve: bool) -> None:
        with self.store.tx():
            m = self.store.one("SELECT * FROM messages WHERE id=?", (mid,))
            if not m:
                raise NotFound("no such message")
            if m["status"] == "withdrawn" or (approve and m["status"] != "draft"):
                raise Conflict(f"message is already {m['status']}")
            if approve and m["created_by"] == actor:
                raise Conflict("a message must be approved by someone other than its author")
            self.store.run("UPDATE messages SET status=?, decided_by=?, decided_at=? WHERE id=?",
                           ("approved" if approve else "withdrawn", actor, now_iso(), mid))
            self.log(actor, "message.approve" if approve else "message.withdraw", f"message {mid}", sent=False)

    def messages(self) -> list[dict]:
        rows = self.store.all("SELECT * FROM messages ORDER BY id DESC")
        wet = self.flood.fill_stage[self._building_cells] < self.planning_stage()
        for m in rows:
            if m["radius"] is not None:
                inside = np.hypot(*(self._building_xy - (m["x"], m["y"])).T) <= m["radius"]
                m["buildings"], m["buildings_wet"] = int(inside.sum()), int((inside & wet).sum())
        return rows

    def history(self) -> dict:
        """The current exercise as it happened: log entries with a scenario time, and mission progress."""
        after = self.store.get("exercise")["after"]
        entries = self.store.all("SELECT seq,at,actor,action,subject,detail FROM audit WHERE seq > ? ORDER BY seq", (after,))
        tracks: dict[int, dict] = {}
        for r in self.store.all("SELECT mission_id,hour,elapsed,held FROM track ORDER BY mission_id, rowid"):
            t = tracks.setdefault(r["mission_id"], {"mission": r["mission_id"], "hour": [], "elapsed": [], "held": []})
            t["hour"].append(round(r["hour"], 4))
            t["elapsed"].append(round(r["elapsed"], 1))
            t["held"].append(bool(r["held"]))
        return {"exercise": self.store.get("exercise")["n"], "hour": self.hour, "entries": entries, "tracks": list(tracks.values())}

    def _track(self, mid: int, elapsed: float, held: bool, force: bool = False) -> None:
        hour = self.hour
        last = self._tracked.get(mid)
        if force or last is None or (hour - last) * 3600 >= TRACK_S:
            self._tracked[mid] = hour
            self.store.run("INSERT INTO track VALUES(?,?,?,?)", (mid, hour, elapsed, held))

    def set_weights(self, actor: str, weights: dict) -> dict:
        clean = priority.validate_weights(weights)
        with self.store.tx():
            old = self.store.get("weights")
            self.store.put("weights", clean)
            self.log(actor, "priority.weights", "policy", old=old, new=clean)
        return clean

    # -- footage --------------------------------------------------------
    def add_clip(self, actor: str, title: str, video: Path, telemetry: Path | None) -> int:
        video_info(video)
        stage = self.stage()
        if telemetry:
            load_telemetry(telemetry, self.world, video)
        with self.store.tx():
            cid = self.store.run(
                "INSERT INTO clips(title,kind,video,telemetry,credit,hour,stage) VALUES(?,?,?,?,?,?,?)",
                (title, "upload", f"uploads/{video.name}", f"uploads/{telemetry.name}" if telemetry else None,
                 f"Uploaded by {actor}", self.hour, stage))
            self.log(actor, "clip.upload", f"clip {cid}", title=title, telemetry=bool(telemetry))
        return cid

    def media(self, ref: str) -> Path:
        """Resolve a stored reference. The database holds no absolute paths, so it can be moved or restored elsewhere."""
        folder, name = ref.split("/", 1)
        return {"samples": self.cfg.samples_dir, "uploads": self.cfg.data_dir / "uploads"}[folder] / name

    def detector(self) -> PersonDetector:
        if self._detector is None:
            self._detector = PersonDetector(self.cfg.model_dir, self.cfg.model, self.cfg.threads)
        return self._detector

    def start_processing(self, actor: str, clip_id: int) -> threading.Thread:
        clip = self.store.one("SELECT * FROM clips WHERE id=?", (clip_id,))
        if not clip:
            raise NotFound("no such clip")
        if clip["status"] == "done":
            raise Conflict("this clip has already been processed")
        detector = self.detector()  # raises ModelMissing before anything changes
        if not self._job.acquire(blocking=False):
            raise Conflict("another clip is being processed")
        try:
            with self.store.tx():
                self.store.run("UPDATE clips SET status='processing', error=NULL WHERE id=?", (clip_id,))
                self.log(actor, "clip.process", f"clip {clip_id}", model=detector.name)
            th = threading.Thread(target=self._process, args=(clip, detector), name=f"clip-{clip_id}", daemon=True)
            th.start()
        except BaseException:
            self._job.release()
            raise
        return th

    def _process(self, clip: dict, detector: PersonDetector) -> None:
        cid = clip["id"]

        def progress(p: float) -> None:
            if self.stopping.is_set():
                raise RuntimeError("the server is shutting down")
            self.progress[cid] = p
            self.notify({"type": "clip", "id": cid, "progress": round(p, 3)})

        try:
            video = self.media(clip["video"])
            tel = load_telemetry(self.media(clip["telemetry"]), self.world, video)[0] if clip["telemetry"] else None
            r = process(video, detector, self.world, self.flood, clip["stage"], tel, progress=progress)
            stats = {"frames_sampled": r.frames, "boxes": r.boxes, "candidates": len(r.candidates),
                     "short_tracks_dropped": r.dropped_tracks, "boxes_without_position": r.unlocated_boxes,
                     "duration_s": round(r.duration, 1), "width": r.size[0], "height": r.size[1], "model": detector.name}
            with self.store.tx():
                for c in r.candidates:
                    self.store.run(
                        "INSERT INTO detections(clip_id,track,score,mean_score,sightings,t_first,t_last,t_best,box,trail,"
                        "x,y,radius95,location_source,water_depth,crop) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (cid, c.track, c.score, c.mean_score, c.sightings, c.t_first, c.t_last, c.t_best,
                         json.dumps(c.box), json.dumps(c.trail), c.x, c.y, c.radius95,
                         "projected" if c.x is not None else "none", c.water_depth, c.crop))
                self.store.run("UPDATE clips SET status='done', stats=? WHERE id=?", (json.dumps(stats), cid))
                self.log("system", "clip.done", f"clip {cid}", **stats)
        except Exception as e:  # noqa: BLE001 - a worker thread must record every failure
            if not self.stopping.is_set():
                log.exception("clip %s failed", cid)
                known = isinstance(e, (FootageError, TelemetryError))
                self.store.run("UPDATE clips SET status='failed', error=? WHERE id=?",
                               (str(e) if known else "processing failed; see the server log", cid))
        finally:
            self.progress.pop(cid, None)
            self._job.release()
            self.notify({"type": "refresh", "what": "clips"})

    # -- verification ---------------------------------------------------
    def review(self, actor: str, det_id: int, decision: str, people: int = 1, exposure: str = "in_water",
               vulnerability: str = "none", note: str = "", location: tuple[float, float] | None = None,
               join: int | None = None, same_people: bool = False) -> dict:
        """Record a human decision. Confirming creates or extends an incident."""
        if decision not in ("confirm", "reject"):
            raise ValueError("decision must be confirm or reject")
        with self.store.tx():
            d = self.store.one("SELECT * FROM detections WHERE id=?", (det_id,))
            if not d:
                raise NotFound("no such detection")
            if d["status"] != "pending":
                raise Conflict(f"already {d['status']} by {d['reviewed_by']}")
            if decision == "reject":
                self.store.run("UPDATE detections SET status='rejected', reviewed_by=?, reviewed_at=?, note=? WHERE id=?",
                               (actor, now_iso(), note, det_id))
                self.log(actor, "detection.reject", f"detection {det_id}", note=note)
                return {"incident": None}
            x, y, r, src = d["x"], d["y"], d["radius95"], d["location_source"]
            if location:
                x, y = location
                r, src = None, "operator"
            if x is None or y is None:
                raise ValueError("this detection has no position; place it on the map before confirming")
            if not self.world.frame.contains(x, y):
                raise ValueError("the position is outside the mapped area")
            clip = self.store.one("SELECT hour FROM clips WHERE id=?", (d["clip_id"],))
            if join is not None:
                inc = self.store.one("SELECT * FROM incidents WHERE id=?", (join,))
                if not inc or inc["status"] not in ("open",):
                    raise Conflict("that incident is not open")
                iid = join
                if not same_people:
                    self.store.run("UPDATE incidents SET people=people+? WHERE id=?", (people, iid))
                if priority.EXPOSURE[exposure] > priority.EXPOSURE[inc["exposure"]]:
                    self.store.run("UPDATE incidents SET exposure=? WHERE id=?", (exposure, iid))
                if priority.VULNERABILITY[vulnerability] > priority.VULNERABILITY[inc["vulnerability"]]:
                    self.store.run("UPDATE incidents SET vulnerability=? WHERE id=?", (vulnerability, iid))
            else:
                iid = self._new_incident(actor, x, y, r, people, exposure, vulnerability, min(clip["hour"], self.hour),
                                         f"detection {det_id}", note)
            self.store.run(
                "UPDATE detections SET status='confirmed', reviewed_by=?, reviewed_at=?, note=?, incident_id=?, x=?, y=?, "
                "radius95=?, location_source=? WHERE id=?", (actor, now_iso(), note, iid, x, y, r, src, det_id))
            self.log(actor, "detection.confirm", f"detection {det_id}", incident=iid, people=people,
                             exposure=exposure, vulnerability=vulnerability, joined=join is not None, same_people=same_people)
        return {"incident": iid}

    def report_incident(self, actor: str, x: float, y: float, people: int, exposure: str, vulnerability: str, note: str) -> int:
        """A person reported to the operator directly, e.g. by phone."""
        if not self.world.frame.contains(x, y):
            raise ValueError("the position is outside the mapped area")
        with self.store.tx():
            iid = self._new_incident(actor, x, y, None, people, exposure, vulnerability, self.hour, "operator report", note)
            self.log(actor, "incident.report", f"incident {iid}", people=people)
        return iid

    def _new_incident(self, actor, x, y, r, people, exposure, vulnerability, hour, source, note) -> int:
        if not 1 <= people <= 200:
            raise ValueError("people must be between 1 and 200")
        if exposure not in priority.EXPOSURE or vulnerability not in priority.VULNERABILITY:
            raise ValueError("unknown exposure or vulnerability")
        return self.store.run(
            "INSERT INTO incidents(x,y,radius95,people,exposure,vulnerability,first_seen_hour,source,created_by,created_at,note)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)", (x, y, r, people, exposure, vulnerability, hour, source, actor, now_iso(), note))

    def close_incident(self, actor: str, iid: int, note: str) -> None:
        with self.store.tx():
            inc = self.store.one("SELECT status FROM incidents WHERE id=?", (iid,))
            if not inc:
                raise NotFound("no such incident")
            if inc["status"] != "open":
                raise Conflict(f"incident is {inc['status']}")
            self.store.run("UPDATE incidents SET status='closed', note=? WHERE id=?", (note, iid))
            self.log(actor, "incident.close", f"incident {iid}", note=note)

    def incidents(self) -> list[dict]:
        hour, weights = self.hour, self.store.get("weights")
        now, later = self.stage(), self.hydro.stage(min(HOURS - 1, hour + 3))
        plan_stage = round(self.planning_stage() * 20) / 20
        trucks = [t for t in self.teams() if t["mode"] == "vehicle"]
        out = []
        for i in self.store.all("SELECT * FROM incidents ORDER BY id"):
            p = (i["x"], i["y"])
            i["lat"], i["lon"] = (round(v, 6) for v in self.world.frame.to_latlon(*p))
            i["depth_now"] = round(self.flood.depth_at(*p, now), 2)
            i["depth_later"] = round(self.flood.depth_at(*p, later), 2)
            i["vehicle_reachable"] = any(
                self.planner.travel("vehicle", plan_stage, (t["x"], t["y"]), p) < float("inf") for t in trucks)
            i["priority"] = priority.score(priority.Situation(
                i["exposure"], i["depth_now"], i["depth_later"], i["vulnerability"], i["people"],
                i["vehicle_reachable"], max(0.0, hour - i["first_seen_hour"])), weights)
            out.append(i)
        return sorted(out, key=lambda i: (-i["priority"]["score"], i["id"]))

    # -- teams and missions ---------------------------------------------
    def teams(self) -> list[dict]:
        busy = {m["team_id"]: m for m in self.store.all(
            "SELECT id, team_id, status FROM missions WHERE kind='rescue' AND status IN ('pending','approved','active')")}
        out = self.store.all("SELECT * FROM teams ORDER BY id")
        for t in out:
            m = busy.get(t["id"])
            t["mission_id"], t["state"] = (m["id"], m["status"]) if m else (None, "available")
        return out

    def _round(self, reserve: Iterable[str] = ()) -> tuple[list[dict], list[dict], float]:
        kept = set(reserve)
        if unknown := kept - {t["id"] for t in self.teams()}:
            raise ValueError(f"unknown team: {', '.join(sorted(unknown))}")
        teams = [t for t in self.teams() if t["state"] == "available" and t["id"] not in kept]
        incidents = [i for i in self.incidents() if i["status"] == "open"]
        return teams, incidents, self.planning_stage()

    def preview(self, reserve: Iterable[str] = ()) -> dict:
        teams, incidents, stage = self._round(reserve)
        if not incidents:
            raise Conflict("there is no open, verified incident to plan for")
        if not teams:
            raise Conflict("no team is available")
        return self.planner.assign(teams, incidents, stage)

    def submit_plans(self, actor: str, reserve: Iterable[str] = ()) -> list[int]:
        """Turn the optimised assignment into missions that wait for approval."""
        with self.store.tx():
            teams, incidents, stage = self._round(reserve)
            if not incidents or not teams:
                raise Conflict("nothing to plan: need an open incident and an available team")
            result = self.planner.assign(teams, incidents, stage)
            by_team, by_inc = {t["id"]: t for t in teams}, {i["id"]: i for i in incidents}
            ids = []
            for a in result["optimised"]["teams"]:
                team, stops = by_team[a["team"]], [by_inc[i] for i in a["incidents"]]
                plan = self.planner.rescue_plan(team, stops, stage, self.hour)
                title = f"{team['name']}: {_n(len(stops), 'stop', 'stops')}, {_n(plan['people'], 'person', 'people')}"
                ids.append(self._new_mission(actor, "rescue", title, plan, team["id"]))
                for s in stops:
                    self.store.run("UPDATE incidents SET status='assigned' WHERE id=?", (s["id"],))
            if not ids:
                raise Conflict("no team can reach an open incident with its remaining capacity")
            return ids

    def submit_survey(self, actor: str, req: drones.SurveyRequest) -> int:
        f = self.world.frame
        if not (f.contains(req.x, req.y) and f.contains(req.x + req.width - 1, req.y + req.height - 1) and f.contains(*req.base)):
            raise ValueError("the survey area must lie inside the map")
        sim = drones.simulate(req)
        if not sim["finished"]:
            raise ValueError("the fleet cannot finish this area; reduce it or add drones")
        plan = {"kind": "survey", "request": asdict(req), "total_s": sim["duration"], **sim}
        with self.store.tx():
            title = f"Survey {req.width:.0f} x {req.height:.0f} m with {_n(req.drones, 'drone', 'drones')}"
            return self._new_mission(actor, "survey", title, plan, None)

    def _new_mission(self, actor, kind, title, plan, team) -> int:
        raw = json.dumps(plan, separators=(",", ":"), sort_keys=True)
        mid = self.store.run(
            "INSERT INTO missions(kind,team_id,title,status,plan,plan_hash,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
            (kind, team, title, "pending", raw, plan_digest(raw), actor, now_iso()))
        self.log(actor, "mission.submit", f"mission {mid}", kind=kind, plan_hash=plan_digest(raw)[:16])
        return mid

    def mission(self, mid: int) -> dict:
        m = self.store.one("SELECT * FROM missions WHERE id=?", (mid,))
        if not m:
            raise NotFound("no such mission")
        return m

    def decide(self, actor: str, mid: int, approve: bool, plan_hash: str, note: str = "") -> None:
        with self.store.tx():
            m = self.mission(mid)
            if m["status"] != "pending":
                raise Conflict(f"mission is {m['status']}")
            if approve and m["created_by"] == actor:
                raise Conflict("a plan must be approved by someone other than its author")
            if plan_hash != m["plan_hash"]:
                raise Conflict("the plan you reviewed is not the current plan")
            if approve:
                self.store.run("UPDATE missions SET status='approved', approved_by=?, approved_at=?, approved_hash=plan_hash, "
                               "decision_note=? WHERE id=?", (actor, now_iso(), note, mid))
            else:
                self.store.run("UPDATE missions SET status='rejected', decision_note=?, finished_at=? WHERE id=?", (note, now_iso(), mid))
                self._release(m)
            self.log(actor, "mission.approve" if approve else "mission.reject", f"mission {mid}",
                             note=note, plan_hash=m["plan_hash"][:16])

    def start(self, actor: str, mid: int) -> None:
        with self.store.tx():
            m = self.mission(mid)
            if m["status"] != "approved":
                raise Conflict(f"mission cannot start: it is {m['status']}, not approved")
            if m["kind"] == "rescue":
                blocked = self.planner.blocked_ahead(m["plan"], 0.0, self.planning_stage())
                if blocked:
                    raise Conflict(f"the approved route is no longer usable: {blocked}. Cancel it and plan again")
            self.store.run("UPDATE missions SET status='active', started_by=?, started_at=? WHERE id=?", (actor, now_iso(), mid))
            self.store.put("running", True)
            self._track(mid, 0.0, False, force=True)
            self.log(actor, "mission.start", f"mission {mid}", hour=round(self.hour, 2))

    def stop(self, actor: str, mid: int, note: str) -> None:
        """Cancel before the start, or abort under way."""
        with self.store.tx():
            m = self.mission(mid)
            if m["status"] not in ("pending", "approved", "active"):
                raise Conflict(f"mission is already {m['status']}")
            status = "aborted" if m["status"] == "active" else "cancelled"
            self.store.run("UPDATE missions SET status=?, decision_note=?, finished_at=?, held=NULL WHERE id=?",
                           (status, note, now_iso(), mid))
            if m["kind"] == "rescue" and status == "aborted":
                x, y = position_at(m["plan"], m["elapsed"])
                self.store.run("UPDATE teams SET x=?, y=? WHERE id=?", (x, y, m["team_id"]))
            if status == "aborted":
                self._track(mid, m["elapsed"], False, force=True)
            self._release(m)
            self.log(actor, f"mission.{status}", f"mission {mid}", note=note)

    def _release(self, m: dict) -> None:
        """Give incidents that were not picked up back to the queue."""
        if m["kind"] == "rescue":
            for s in m["plan"]["stops"]:
                self.store.run("UPDATE incidents SET status='open' WHERE id=? AND status='assigned'", (s["incident"],))

    # -- simulated time -------------------------------------------------
    def advance(self, seconds: float) -> list[dict]:
        """Move scenario time forward and update active missions."""
        events: list[dict] = []
        with self.store.tx():
            self.store.put("hour", min(HOURS - 1.0, self.hour + seconds / 3600))
            stage = self.stage()
            for m in self.store.all("SELECT * FROM missions WHERE status='active'"):
                plan, held = m["plan"], None
                if m["kind"] == "rescue":
                    held = self.planner.blocked_ahead(plan, m["elapsed"], stage)
                if held != m["held"]:
                    self.store.run("UPDATE missions SET held=? WHERE id=?", (held, m["id"]))
                    self.log("system", "mission.hold" if held else "mission.resume", f"mission {m['id']}", reason=held)
                    events.append({"type": "alert", "level": "warning" if held else "info",
                                   "text": f"Mission {m['id']} holding: {held}" if held else f"Mission {m['id']} moving again"})
                if held:
                    self._track(m["id"], m["elapsed"], True, force=held != m["held"])
                    continue
                before, now = m["elapsed"], min(plan["total_s"], m["elapsed"] + seconds)
                self.store.run("UPDATE missions SET elapsed=? WHERE id=?", (now, m["id"]))
                self._track(m["id"], now, False, force=now >= plan["total_s"] or bool(m["held"]))
                for s in plan.get("stops", []):
                    if before < s["depart"] <= now:
                        self.store.run("UPDATE incidents SET status='on_board' WHERE id=?", (s["incident"],))
                        self.log("system", "incident.on_board", f"incident {s['incident']}", mission=m["id"])
                        events.append({"type": "alert", "level": "info", "text": f"Incident {s['incident']}: {s['people']} on board"})
                if now >= plan["total_s"]:
                    self._complete(m)
                    events.append({"type": "alert", "level": "good", "text": f"Mission {m['id']} completed (simulated)"})
        return events

    def _complete(self, m: dict) -> None:
        self.store.run("UPDATE missions SET status='completed', finished_at=? WHERE id=?", (now_iso(), m["id"]))
        if m["kind"] == "rescue":
            for s in m["plan"]["stops"]:
                self.store.run("UPDATE incidents SET status='delivered' WHERE id=?", (s["incident"],))
            d = m["plan"]["dropoff"]
            self.store.run("UPDATE teams SET x=?, y=? WHERE id=?", (d["x"], d["y"], m["team_id"]))
        self.log("system", "mission.complete", f"mission {m['id']}", hour=round(self.hour, 2))

    # -- misc -----------------------------------------------------------
    def forecast(self) -> dict:
        if self._forecast is None:
            self._forecast = run_experiment(self.series)
        return self._forecast

    def upload_dir(self) -> Path:
        d = self.cfg.data_dir / "uploads"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def free_space_ok(self) -> bool:
        return shutil.disk_usage(self.cfg.data_dir).free > 1 << 30


__all__ = ["Conflict", "NotFound", "Operations", "PlanError"]
