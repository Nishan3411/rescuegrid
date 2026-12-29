"""Score the whole footage pipeline on the synthetic clip with known ground truth.

    python scripts/eval/eval_pipeline.py [confidence]
"""

import json
import math
import sys
import time
from pathlib import Path

import numpy as np
from scipy.optimize import linear_sum_assignment

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from rescuegrid.flood import FloodModel  # noqa: E402
from rescuegrid.vision.detector import PersonDetector  # noqa: E402
from rescuegrid.vision.pipeline import PipelineConfig, load_telemetry, process  # noqa: E402
from rescuegrid.world import World  # noqa: E402

world = World(ROOT / "data/vadodara")
flood = FloodModel(world)
clip = ROOT / "samples/synthetic_flood.mp4"
tel, raw = load_telemetry(ROOT / "samples/synthetic_flood.telemetry.json", world, clip)
truth = json.loads((ROOT / "samples/synthetic_flood.truth.json").read_text())["people"]
cfg = PipelineConfig(confidence=float(sys.argv[1]) if len(sys.argv) > 1 else 0.35)
t = time.perf_counter()
res = process(clip, PersonDetector(ROOT / "models"), world, flood, raw["water_stage_m"], tel, cfg)
dt = time.perf_counter() - t
visible = [p for p in truth if p["frames_in_view"] >= 10]
cost = np.array([[math.dist((c.x, c.y), (p["x"], p["y"])) for p in visible] for c in res.candidates]).reshape(-1, len(visible))
hits = []
if cost.size:
    for i, j in zip(*linear_sum_assignment(np.minimum(cost, 50))):
        if cost[i, j] < 12:
            hits.append((visible[j]["id"], visible[j]["where"], round(cost[i, j], 2), round(res.candidates[i].radius95, 2),
                         round(res.candidates[i].score, 2), res.candidates[i].sightings))
for h in sorted(hits):
    print("person {} ({}): error {:.2f} m, radius95 {:.2f} m, score {:.2f}, sightings {}".format(*h))
err = [h[2] for h in hits]
print(json.dumps({
    "frames_sampled": res.frames, "boxes": res.boxes, "people_visible": len(visible), "candidates": len(res.candidates),
    "matched": len(hits), "false_or_duplicate": len(res.candidates) - len(hits), "short_tracks_dropped": res.dropped_tracks,
    "median_error_m": round(float(np.median(err)), 2) if err else None, "max_error_m": max(err, default=None),
    "inside_radius95": f"{sum(h[2] <= h[3] for h in hits)}/{len(hits)}", "seconds": round(dt, 1),
}))
