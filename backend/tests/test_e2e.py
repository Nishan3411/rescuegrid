"""End-to-end test against the real server process, over HTTP and WebSocket.

footage -> detection -> human verification -> prioritisation -> route ->
approval -> simulated mission -> report, then SIGTERM and a restart.
"""

import json
import os
import signal
import socket
import subprocess
import sys
import time

import cv2
import httpx
import pytest
from conftest import ROOT
from websockets.sync.client import connect

PASSWORD = "e2e-password-1"
CLIP_SECONDS = 14.0


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Server:
    def __init__(self, data_dir):
        self.port, self.data_dir = free_port(), data_dir
        self.base = f"http://127.0.0.1:{self.port}"

    def start(self):
        env = os.environ | {"PYTHONPATH": str(ROOT / "backend"), "RESCUEGRID_PORT": str(self.port),
                            "RESCUEGRID_DATA_DIR": str(self.data_dir), "RESCUEGRID_DEMO_PASSWORD": PASSWORD}
        self.log = open(self.data_dir / "server.log", "a")  # noqa: SIM115 - closed in stop()
        self.proc = subprocess.Popen([sys.executable, "-m", "rescuegrid"], env=env, stdout=self.log, stderr=self.log)
        for _ in range(240):
            assert self.proc.poll() is None, (self.data_dir / "server.log").read_text()
            try:
                if httpx.get(f"{self.base}/healthz", timeout=2).status_code == 200:
                    return self
            except httpx.HTTPError:
                time.sleep(0.25)
        pytest.fail("the server did not become healthy")

    def stop(self) -> int:
        self.proc.send_signal(signal.SIGTERM)
        code = self.proc.wait(30)
        self.log.close()
        return code

    def login(self, user) -> httpx.Client:
        c = httpx.Client(base_url=self.base, headers={"X-RescueGrid": "1"}, timeout=60)
        r = c.post("/api/login", json={"username": user, "password": PASSWORD})
        assert r.status_code == 200, r.text
        return c


def wait_for(check, seconds, what):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if out := check():
            return out
        time.sleep(0.5)
    pytest.fail(f"timed out waiting for {what}")


def short_clip(tmp_path):
    """First seconds of the synthetic flight, with matching telemetry."""
    src = cv2.VideoCapture(str(ROOT / "samples/synthetic_flood.mp4"))
    fps = src.get(cv2.CAP_PROP_FPS)
    out = cv2.VideoWriter(str(tmp_path / "clip.mp4"), cv2.VideoWriter_fourcc(*"mp4v"), fps, (1920, 1080))
    for _ in range(int(CLIP_SECONDS * fps)):
        ok, img = src.read()
        assert ok
        out.write(img)
    src.release()
    out.release()
    tel = json.loads((ROOT / "samples/synthetic_flood.telemetry.json").read_text())
    tel["samples"] = [s for s in tel["samples"] if s["t"] <= CLIP_SECONDS]
    (tmp_path / "tel.json").write_text(json.dumps(tel))
    return tmp_path / "clip.mp4", tmp_path / "tel.json"


@pytest.fixture
def server(tmp_path):
    s = Server(tmp_path)
    s.start()
    yield s
    if s.proc.poll() is None:
        s.stop()


def test_full_flow_from_footage_to_report(server, tmp_path):
    op, boss, viewer = server.login("operator"), server.login("commander"), server.login("observer")

    # 1. Footage: upload and process with the real model.
    video, tel = short_clip(tmp_path)
    with video.open("rb") as v, tel.open("rb") as t:
        r = op.post("/api/clips", data={"title": "E2E flight"}, files={"video": ("clip.mp4", v), "telemetry": ("tel.json", t)})
    assert r.status_code == 201, r.text
    clip = r.json()["id"]
    assert viewer.post(f"/api/clips/{clip}/process").status_code == 403
    assert op.post(f"/api/clips/{clip}/process").status_code == 202

    def finished():
        c = next(c for c in op.get("/api/clips").json() if c["id"] == clip)
        assert c["status"] != "failed", c["error"]
        return c if c["status"] == "done" else None

    done = wait_for(finished, 900, "video processing")  # about 30 s on an idle laptop

    # 2. Detections exist, near the true positions, and count for nothing yet.
    found = op.get("/api/detections", params={"clip": clip}).json()
    assert len(found) == done["stats"]["candidates"] >= 3
    truth = json.loads((ROOT / "samples/synthetic_flood.truth.json").read_text())["people"]
    assert all(min(((d["x"] - p["x"]) ** 2 + (d["y"] - p["y"]) ** 2) ** 0.5 for p in truth) < 12 for d in found)
    assert op.get("/api/incidents").json() == []
    assert op.post("/api/plans/preview").status_code == 409
    assert op.get(f"/api/detections/{found[0]['id']}/crop.jpg").content[:2] == b"\xff\xd8"

    # 3. Human verification: one rejected, the others confirmed.
    assert viewer.post(f"/api/detections/{found[0]['id']}/review", json={"decision": "confirm"}).status_code == 403
    assert op.post(f"/api/detections/{found[-1]['id']}/review", json={"decision": "reject", "note": "test"}).status_code == 200
    for n, d in enumerate(found[:-1]):
        body = {"decision": "confirm", "people": 1 + n % 2, "exposure": "on_roof" if n % 2 else "in_water",
                "vulnerability": "medical" if n == 1 else "none"}
        assert op.post(f"/api/detections/{d['id']}/review", json=body).status_code == 200

    # 4. Prioritised list, highest score first, with an explanation.
    inc = op.get("/api/incidents").json()
    assert len(inc) == len(found) - 1
    scores = [i["priority"]["score"] for i in inc]
    assert scores == sorted(scores, reverse=True) and all(i["priority"]["contributions"] for i in inc)

    # 5. Plans with routes.
    ids = op.post("/api/plans/submit").json()["missions"]
    missions = {m["id"]: m for m in op.get("/api/missions").json()}
    planned = [s["incident"] for i in ids for s in missions[i]["plan"]["stops"]]
    assert planned and len(planned) == len(set(planned))
    assert all(len(missions[i]["plan"]["pts"]) == len(missions[i]["plan"]["t"]) > 10 for i in ids)

    # 6. The gate: no start before a second person approves.
    for c in (op, boss):
        assert c.post(f"/api/missions/{ids[0]}/start").status_code == 409
    for i in ids:
        yes = {"approve": True, "plan_hash": missions[i]["plan_hash"]}
        assert op.post(f"/api/missions/{i}/decision", json=yes).status_code == 403
        assert boss.post(f"/api/missions/{i}/decision", json=yes).status_code == 200

    # 7. Simulated missions, watched over the WebSocket.
    assert op.post("/api/clock", json={"speed": 600}).status_code == 200
    for i in ids:
        assert op.post(f"/api/missions/{i}/start").status_code == 200
    cookie = "; ".join(f"{k}={v}" for k, v in viewer.cookies.items())
    seen, moved = set(), False
    with connect(server.base.replace("http", "ws") + "/ws", additional_headers={"Cookie": cookie}) as ws:
        first, end = None, time.monotonic() + 120
        while time.monotonic() < end:
            m = json.loads(ws.recv(timeout=20))
            seen.add(m["type"])
            if m["type"] != "tick":
                continue
            pos = {t["id"]: (t["x"], t["y"]) for t in m["teams"]}
            first = first or pos
            moved |= pos != first
            if not m["missions"]:
                break
    assert moved and {"tick", "alert"} <= seen
    status = {m["id"]: m["status"] for m in op.get("/api/missions").json()}
    assert all(status[i] == "completed" for i in ids)
    delivered = {i["id"] for i in op.get("/api/incidents").json() if i["status"] == "delivered"}
    assert delivered == set(planned)

    # 8. Report.
    page = viewer.get("/api/report.html").text
    assert "Do not use this report for real rescue decisions" in page
    assert f"{len(found) - 1} confirmed, 1 rejected" in page and "commander" in page
    assert viewer.get("/api/report.pdf").content.startswith(b"%PDF-")
    log = viewer.get("/api/audit", params={"limit": 500}).json()
    assert log["intact"] and {"mission.approve", "mission.start", "mission.complete"} <= {e["action"] for e in log["entries"]}

    # 9. SIGTERM is graceful and everything survives a restart.
    assert server.stop() in (0, -signal.SIGTERM)
    assert "state saved, shutdown complete" in (server.data_dir / "server.log").read_text()
    server.start()
    again = server.login("observer")
    assert {m["id"]: m["status"] for m in again.get("/api/missions").json()} == status
    assert again.get("/api/audit").json()["intact"]
    assert viewer.get("/api/me").status_code == 200  # sessions survive too


def test_real_server_refuses_unapproved_mission_and_strangers(server):
    op = server.login("operator")
    op.post("/api/incidents", json={"x": 4700, "y": 3300, "people": 2})
    mid = op.post("/api/plans/submit").json()["missions"][0]
    r = op.post(f"/api/missions/{mid}/start")
    assert r.status_code == 409 and "not approved" in r.json()["detail"]
    time.sleep(1.5)
    m = op.get("/api/missions").json()[0]
    assert m["status"] == "pending" and m["elapsed"] == 0
    assert httpx.post(f"{server.base}/api/missions/{mid}/start", headers={"X-RescueGrid": "1"}).status_code == 401
