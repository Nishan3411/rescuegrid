"""A disposable copy of RescueGrid with an exercise already under way.

    .venv/bin/python scripts/demo.py --port 7552 --stage busy

Everything goes into its own folder (a temporary one unless --dir is given), never
into var/. The four demo accounts share the password given with --password. The
"reviewer" of this script decides from the ground truth of the synthetic clip; in
the real program a person decides from the picture.

Stages: ``fresh`` (nothing found yet), ``found`` (clip scanned, nobody has looked),
``busy`` (rescues finished, under way and waiting for a decision).
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

import uvicorn  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from rescuegrid.api import create_app  # noqa: E402
from rescuegrid.config import Settings  # noqa: E402

REPORTS = [  # invented telephone reports
    (4700, 3300, 3, "on_roof", "vulnerable", "Two children and a grandparent on a flat roof"),
    (3300, 3900, 2, "on_roof", "none", "Caller says water is at the first floor"),
    (4460, 5230, 5, "on_roof", "medical", "One person needs insulin"),
]


class Player:
    def __init__(self, c: TestClient, password: str):
        self.c, self.password, self.ops = c, password, c.app.state.ops
        self.seen: set[int] = set()

    def as_(self, role: str) -> Player:
        self.c.cookies.clear()
        self.call("POST", "/api/login", username=role, password=self.password)
        return self

    def call(self, method: str, url: str, **body):
        r = self.c.request(method, url, json=body or None)
        if r.status_code >= 400:
            raise SystemExit(f"{method} {url}: {r.status_code} {r.text}")
        return r.json()

    def get(self, url: str):
        return self.c.get(url).json()

    def scan(self) -> None:
        self.as_("operator").call("POST", "/api/clips/1/process")
        while self.get("/api/clips")[0]["status"] == "processing":
            time.sleep(1)
        print("  clip scanned:", self.get("/api/clips")[0]["stats"], flush=True)

    def review(self, limit: int) -> None:
        """Confirm what matches a true person not yet counted, reject the rest."""
        truth = json.loads((ROOT / "samples" / "synthetic_flood.truth.json").read_text())["people"]
        waiting = [d for d in self.get("/api/detections") if d["status"] == "pending"]
        for d in sorted(waiting, key=lambda d: d["t_first"])[:limit]:
            near = min(range(len(truth)), key=lambda i: math.dist((d["x"], d["y"]), (truth[i]["x"], truth[i]["y"])))
            p = truth[near]
            real = math.dist((d["x"], d["y"]), (p["x"], p["y"])) < 12 and near not in self.seen
            if not real:
                note = "Same person as an earlier candidate" if near in self.seen else "No person in the picture"
                self.call("POST", f"/api/detections/{d['id']}/review", decision="reject", note=note)
                continue
            self.seen.add(near)
            open_ = [i for i in self.get("/api/incidents") if i["status"] == "open" and math.dist((i["x"], i["y"]), (d["x"], d["y"])) < 25]
            self.call("POST", f"/api/detections/{d['id']}/review", decision="confirm", people=1,
                      exposure="on_roof" if p["where"] == "roof" else "in_water",
                      **({"join": open_[0]["id"]} if open_ else {}))

    def report(self, rows) -> None:
        for x, y, people, exposure, vulnerability, note in rows:
            self.call("POST", "/api/incidents", x=x, y=y, people=people, exposure=exposure, vulnerability=vulnerability, note=note)

    def decide(self, m: dict, approve: bool = True, note: str = "") -> None:
        self.call("POST", f"/api/missions/{m['id']}/decision", approve=approve, plan_hash=m["plan_hash"], note=note)

    def start(self, m: dict) -> None:
        self.call("POST", f"/api/missions/{m['id']}/start")
        self.ops.store.put("running", False)  # this script moves the clock itself

    def pending(self) -> list[dict]:
        return [m for m in reversed(self.get("/api/missions")) if m["status"] == "pending"]

    def run_until(self, done, step: float = 20) -> None:
        for _ in range(2000):
            if done():
                return
            self.ops.advance(step)
        raise SystemExit("the exercise did not reach its next step")

    def busy(self) -> None:
        self.as_("operator")
        self.call("POST", "/api/clock", hour=61.2)
        self.call("POST", "/api/surveys", x=5250, y=4680, width=700, height=560, base_x=5250, base_y=4600, drones=3, seed=4)
        self.as_("commander").decide(self.pending()[0], note="Area is clear of the hospital approach")
        self.as_("operator").start(self.get("/api/missions")[0])
        self.run_until(lambda: self.get("/api/missions")[0]["status"] == "completed")
        self.scan()
        self.report(REPORTS[:1])
        self.review(6)
        self.call("POST", "/api/plans/submit", reserve=["boat-3", "truck-2"])
        self.call("POST", "/api/messages", audience="residents", channel="text", x=5650, y=4950, radius=500,
                  body="EXERCISE. Water is still rising near you. Go to the highest floor or the roof and wait. Do not walk through water.")
        self.as_("commander")
        for m in self.pending():
            self.decide(m, note="Depths checked on the map")
        self.call("POST", "/api/messages/1/decision", approve=True)
        self.as_("operator")
        first = [m for m in reversed(self.get("/api/missions")) if m["status"] == "approved"]
        for m in first:
            self.start(m)
        self.run_until(lambda: all(self.ops.mission(m["id"])["status"] == "completed" for m in first[:1]))
        self.report(REPORTS[1:])
        self.review(3)
        self.call("POST", "/api/surveys", x=4250, y=4850, width=640, height=480, base_x=4300, base_y=4800, drones=3, seed=9)
        self.call("POST", "/api/plans/submit", reserve=["truck-2"])
        self.as_("commander")
        for m in self.pending()[:2]:
            self.decide(m, note="Go")
        self.as_("operator")
        for m in self.get("/api/missions"):
            if m["status"] == "approved":
                self.start(m)
        for _ in range(9):
            self.ops.advance(20)
        self.call("POST", "/api/messages", audience="hospitals", channel="voice",
                  body="EXERCISE. Expect patients by boat within the hour. Keep the ambulance bay clear and tell us "
                       "if water reaches your entrance.")


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--port", type=int, default=7552)
    a.add_argument("--dir", type=Path)
    a.add_argument("--stage", choices=["fresh", "found", "busy"], default="busy")
    a.add_argument("--password", default="demo-password-1")
    a.add_argument("--prepare-only", action="store_true", help="write the data folder and stop")
    o = a.parse_args()
    folder = o.dir or Path(tempfile.mkdtemp(prefix="rescuegrid-demo-"))
    if folder.resolve() == (ROOT / "var").resolve():
        raise SystemExit("var/ belongs to the real installation; choose another folder")
    new = not (folder / "rescuegrid.db").exists()
    cfg = Settings(data_dir=folder, demo_password=o.password, mqtt_host="", port=o.port, host="127.0.0.1",
                   allowed_hosts=["127.0.0.1", "localhost", "testserver"])
    if new and o.stage != "fresh":
        print(f"Preparing the '{o.stage}' stage in {folder} (scanning the clip takes a minute or two)", flush=True)
        with TestClient(create_app(cfg), headers={"X-RescueGrid": "1"}) as c:
            p = Player(c, o.password)
            p.scan() if o.stage == "found" else p.busy()
    if o.prepare_only:
        return
    print(f"RescueGrid demo (SIMULATION) on http://127.0.0.1:{o.port}; data in {folder}", flush=True)
    uvicorn.run(create_app(cfg), host=cfg.host, port=cfg.port, log_level="warning", server_header=False)


if __name__ == "__main__":
    main()
