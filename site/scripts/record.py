"""Records what the site shows from the real program: the city, the flood, the candidates, routes and refusals.

    .venv/bin/python site/scripts/record.py [--dir FOLDER]

Writes public/twin.bin (city and elevation, gzip), public/satellite.webp, public/find/*.webp and data/recorded.json.
Without --dir it scans the synthetic clip first, which takes a minute or two. FOLDER is one that scripts/demo.py
prepared with --stage found.
"""

from __future__ import annotations

import argparse
import gzip
import io
import json
import math
import shutil
import sqlite3
import struct
import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "scripts")]

from demo import Player  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402
from rescuegrid.api import create_app  # noqa: E402
from rescuegrid.config import Settings  # noqa: E402

PASSWORD = "demo-password-1"
STEP = 0.25  # metres of river stage between two recorded values
STREET = (5650.0, 4958.0)


def pack(city: dict, grid: np.ndarray) -> bytes:
    """Little-endian sections, each with its byte length in front. Places are in quarter metres, heights in centimetres."""

    def lines(items, extra):
        n, head, pts = len(items), bytearray(), []
        for it in items:
            p = np.rint(np.asarray(it["p"], float) * 4).astype(int)
            head += struct.pack("<H", len(p)) + extra(it)
            pts.append(np.vstack([p[:1] // 256, p[:1] % 256, np.diff(p, axis=0)]))
        flat = np.vstack(pts)
        if np.abs(flat).max() > 32767:
            raise SystemExit("a step between two points is too long")
        return struct.pack("<I", n) + bytes(head) + flat.astype("<i2").tobytes()

    def raster(a):
        cm = np.where(a >= 600, 65535, np.rint(np.clip(a, 0, 600) * 100)).astype(np.uint16)
        return np.diff(cm.ravel(), prepend=np.uint16(0)).astype("<u2").tobytes()

    parts = [
        b"".join(raster(g) for g in grid),
        lines(city["buildings"], lambda b: struct.pack("<HH", round(b["h"] * 100), round(b["z"] * 100))),
        lines(city["roads"], lambda r: struct.pack("<BB", int(r["s"]), int(r["b"]))),
    ]
    return b"".join(struct.pack("<I", len(p)) + p for p in parts)


def record(c: TestClient) -> None:
    p = Player(c, PASSWORD)
    ops = p.ops
    p.as_("operator")
    city, state, world = p.get("/api/world/city.json"), p.get("/api/state"), p.get("/api/world")
    grid = np.frombuffer(c.get("/api/world/grid.bin").content, "<f4").reshape(4, world["rows"], world["cols"])
    (SITE / "public/twin.bin").write_bytes(gzip.compress(pack(city, grid), 9, mtime=0))
    Image.open(io.BytesIO(c.get("/api/satellite/rgb.png").content)).convert("RGB").save(
        SITE / "public/satellite.webp", quality=82, method=6
    )

    # The flood at every quarter metre of river stage.
    stages = [round(s * STEP, 2) for s in range(int(8 / STEP) + 1)]
    rows = [ops.flood.summary(s) for s in stages]
    fill = ops.flood.fill_stage[ops._building_cells]
    health = [q for q in ops.world.pois if q["kind"] in ("hospital", "clinic")]
    wet = np.array([ops.flood.fill_stage[ops.world.cell(q["x"], q["y"])] for q in health])
    flood = {
        "step": STEP,
        "km2": [r["flooded_km2"] for r in rows],
        "closed": [r["roads_impassable_km"] for r in rows],
        "roads": rows[0]["roads_total_km"],
        "buildings": [int((fill < s).sum()) for s in stages],
        "buildingsAll": len(fill),
        "health": [int((wet < s).sum()) for s in stages],
        "healthAll": len(health),
        "map": round(world["width"] * world["height"] / 1e6, 1),
    }

    # The same trip for a truck and a boat team while the river rises.
    base = next(t for t in p.get("/api/teams") if t["id"] == "truck-1")
    routes, shapes, known = {"vehicle": [], "boat": []}, [], {}
    for mode, out in routes.items():
        for s in stages[::2]:
            r = c.post("/api/route", json={"x1": base["x"], "y1": base["y"], "x2": 5232.0, "y2": 4716.0, "mode": mode, "stage": s})
            if r.status_code != 200:
                out.append(None)
                continue
            r = r.json()
            key = json.dumps(r["pts"])
            if key not in known:
                known[key] = len(shapes)
                shapes.append([[round(x), round(y)] for x, y in r["pts"]])
            out.append(
                {
                    "s": round(r["seconds"]),
                    "m": round(r["metres"]),
                    "wet": round(r["wet_metres"]),
                    "deep": round(r["max_depth"], 1),
                    "way": known[key],
                }
            )

    # Every candidate of the scan against the true positions of the synthetic clip.
    truth = json.loads((ROOT / "samples/synthetic_flood.truth.json").read_text())["people"]
    found, seen = [], set()
    shutil.rmtree(SITE / "public/find", ignore_errors=True)
    (SITE / "public/find").mkdir(parents=True)
    for d in sorted(p.get("/api/detections"), key=lambda d: (d["t_first"], d["id"])):
        near = min(truth, key=lambda q: math.dist((d["x"], d["y"]), (q["x"], q["y"])))
        off, n = math.dist((d["x"], d["y"]), (near["x"], near["y"])), len(found) + 1
        kind = "nobody" if off > 12 else "again" if near["id"] in seen else "person"
        if kind == "person":
            seen.add(near["id"])
        Image.open(io.BytesIO(c.get(f"/api/detections/{d['id']}/crop.jpg").content)).convert("RGB").resize((320, 320), Image.LANCZOS).save(
            SITE / f"public/find/{n}.webp", quality=80, method=6
        )
        found.append(
            {
                "n": n,
                "score": round(d["score"], 2),
                "frames": d["sightings"],
                "from": round(d["t_first"], 1),
                "to": round(d["t_last"], 1),
                "x": round(d["x"], 1),
                "y": round(d["y"], 1),
                "r": round(d["radius95"], 1),
                "water": round(d["water_depth"], 1),
                "kind": kind,
                "off": round(off, 1),
                "true": near["id"] if kind != "nobody" else None,
            }
        )
    clip = p.get("/api/clips")[0]["stats"]

    # A search that was simulated before anyone approved it. Every fifth step is enough for the picture.
    sim = c.post(
        "/api/surveys/preview",
        json={
            "x": 5250,
            "y": 4680,
            "width": 700,
            "height": 560,
            "base_x": 5250,
            "base_y": 4600,
            "drones": 3,
            "altitude": 60,
            "seed": 4,
            "wind": 3,
        },
    ).json()
    every = 3
    search = {
        "dt": sim["dt"] * every,
        "swath": sim["swath"],
        "seconds": round(sim["duration"]),
        "coverage": round(sim["coverage"], 3),
        "apart": round(sim["min_separation"], 1),
        "strips": sim["strips"],
        "drones": [
            {"id": d["id"], "track": [[round(q[0], 1), round(q[1], 1), round(q[2], 1)] for q in d["track"][::every]]} for d in sim["drones"]
        ],
    }

    # What the server answers when somebody tries to get around the second person.
    p.as_("operator").review(12)
    answers = []

    def ask(who, what, method, url, **body):
        p.as_(who)
        r = c.request(method, url, json=body or None)
        answers.append(
            {"who": who, "what": what, "status": r.status_code, "answer": r.json().get("detail") or r.json().get("status") or "ok"}
        )
        return r

    ids = p.as_("commander").call("POST", "/api/plans/submit")["missions"]
    m = next(q for q in p.get("/api/missions") if q["id"] == ids[0])
    ask("operator", "sign", "POST", f"/api/missions/{m['id']}/decision", approve=True, plan_hash=m["plan_hash"], note="")
    ask("commander", "own", "POST", f"/api/missions/{m['id']}/decision", approve=True, plan_hash=m["plan_hash"], note="")
    ask("operator", "early", "POST", f"/api/missions/{m['id']}/start")
    p.as_("commander").call("POST", f"/api/missions/{m['id']}/stop", note="recorded for the site")
    ids = p.as_("operator").call("POST", "/api/plans/submit")["missions"]
    m = min((q for q in p.get("/api/missions") if q["id"] in ids), key=lambda q: min(math.dist(STREET, at) for at in q["plan"]["pts"]))
    ask("commander", "changed", "POST", f"/api/missions/{m['id']}/decision", approve=True, plan_hash="0" * 64, note="")
    try:
        ops.store.run("UPDATE missions SET status='active', approved_by=created_by, approved_hash=plan_hash WHERE id=?", (m["id"],))
        raise SystemExit("the database started a plan that its author approved")
    except sqlite3.IntegrityError as e:
        answers.append({"who": "database", "what": "direct", "status": 0, "answer": str(e)})
    ask("commander", "second", "POST", f"/api/missions/{m['id']}/decision", approve=True, plan_hash=m["plan_hash"], note="")
    plan = {
        "hash": m["plan_hash"],
        "title": m["title"],
        "minutes": round(m["plan"]["total_s"] / 60),
        "m": round(m["plan"]["metres"]),
        "wet": round(m["plan"]["wet_metres"]),
        "deep": m["plan"]["max_depth"],
        "to": m["plan"]["dropoff"]["name"],
        "near": round(min(math.dist(STREET, at) for at in m["plan"]["pts"])),
        "pts": [[round(x), round(y)] for x, y in m["plan"]["pts"]],
        "stage": round(m["plan"]["stage"], 2),
    }

    out = {
        "world": {k: world[k] for k in ("width", "height", "rows", "cols", "cell", "start")},
        "stages": [round(s, 3) for s in state["stages"]],
        "rain": state["rain"],
        "flood": flood,
        "base": [round(base["x"], 1), round(base["y"], 1)],
        "routes": routes,
        "ways": shapes,
        "found": found,
        "people": [{"x": q["x"], "y": q["y"], "z": q["z"], "where": q["where"]} for q in truth],
        "clip": {k: clip[k] for k in ("frames_sampled", "boxes", "candidates", "short_tracks_dropped")},
        "search": search,
        "answers": answers,
        "plan": plan,
        "health": [[round(q["x"]), round(q["y"])] for q in ops.world.pois if q["kind"] == "hospital"],
    }
    (SITE / "data/recorded.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(
        "kinds:",
        {k: sum(f["kind"] == k for f in found) for k in ("person", "again", "nobody")},
        "| routes:",
        [[r and round(r["s"] / 60) for r in v] for v in routes.values()],
    )
    for a in answers:
        print(a)


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--dir", type=Path)
    o = a.parse_args()
    with tempfile.TemporaryDirectory(prefix="rescuegrid-record-") as t:
        folder = Path(t) / "data"
        shutil.copytree(o.dir, folder) if o.dir else folder.mkdir()
        cfg = Settings(
            data_dir=folder,
            demo_password=PASSWORD,
            mqtt_host="",
            port=7559,
            host="127.0.0.1",
            allowed_hosts=["127.0.0.1", "localhost", "testserver"],
        )
        with TestClient(create_app(cfg), headers={"X-RescueGrid": "1"}) as c:
            if not o.dir:
                Player(c, PASSWORD).scan()
            c.app.state.ops.store.put("hour", 62.0)
            record(c)


if __name__ == "__main__":
    main()
