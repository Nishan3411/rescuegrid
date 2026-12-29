"""Measure person detection on labelled images.

    python scripts/eval/eval_detector.py coco     <instances_val2017.json> <image_dir> <selection.json>
    python scripts/eval/eval_detector.py visdrone <VisDrone2019-DET-val dir> [n_images]

The datasets are not part of this repository; see docs/EVALUATION.md for where
they come from. Matching is greedy at IoU 0.5 in descending score order.
Predictions that fall on ignore regions (COCO crowds, VisDrone class 0) are
dropped rather than counted as errors.
"""

import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from rescuegrid.vision.detector import PersonDetector  # noqa: E402


def load_coco(ann, images, selection):
    d = json.loads(Path(ann).read_text())
    sel = json.loads(Path(selection).read_text())
    files = {i["id"]: i["file_name"] for i in d["images"]}
    out = {i: ([], []) for i in sel["pos"] + sel["neg"]}
    for a in d["annotations"]:
        if a["category_id"] == 1 and a["image_id"] in out:
            x, y, w, h = a["bbox"]
            out[a["image_id"]][a["iscrowd"]].append([x, y, x + w, y + h])
    return [(Path(images) / files[i], *v) for i, v in out.items()]


def load_visdrone(root, n=150):
    root = Path(root)
    names = sorted(p.stem for p in (root / "annotations").glob("*.txt"))
    step = max(1, len(names) // int(n))
    out = []
    for s in names[::step][: int(n)]:
        gt, ignore = [], []
        for line in (root / "annotations" / f"{s}.txt").read_text().splitlines():
            x, y, w, h, _, cat = map(int, line.split(",")[:6])
            if cat in (1, 2):
                gt.append([x, y, x + w, y + h])
            elif cat == 0:
                ignore.append([x, y, x + w, y + h])
        out.append((root / "images" / f"{s}.jpg", gt, ignore))
    return out


def iou(a, b):
    xy1, xy2 = np.maximum(a[None, :2], b[:, :2]), np.minimum(a[None, 2:], b[:, 2:])
    inter = np.prod(np.clip(xy2 - xy1, 0, None), axis=1)
    area_a = np.prod(a[2:] - a[:2])
    return inter / (area_a + np.prod(b[:, 2:] - b[:, :2], axis=1) - inter + 1e-9), inter / (area_a + 1e-9)


def evaluate(samples, det, tile):
    rows, n_gt, heights, hit_heights, elapsed = [], 0, [], [], 0.0
    for path, gt, ignore in samples:
        img = cv2.imread(str(path))
        t = time.perf_counter()
        pred = det.detect(img, conf=0.05, tile=tile)
        elapsed += time.perf_counter() - t
        g, ig = np.array(gt, float).reshape(-1, 4), np.array(ignore, float).reshape(-1, 4)
        n_gt += len(g)
        heights += (g[:, 3] - g[:, 1]).tolist()
        used = np.zeros(len(g), bool)
        for p in pred[pred[:, 4].argsort()[::-1]]:
            o = iou(p[:4], g)[0] if len(g) else np.zeros(0)
            o = np.where(used, 0, o)
            if len(o) and o.max() >= 0.5:
                used[o.argmax()] = True
                rows.append((p[4], 1))
                if p[4] >= 0.35:
                    hit_heights.append(g[o.argmax(), 3] - g[o.argmax(), 1])
            elif len(ig) and iou(p[:4], ig)[1].max() > 0.5:
                continue
            else:
                rows.append((p[4], 0))
    r = np.array(sorted(rows, reverse=True))
    tp = np.cumsum(r[:, 1])
    prec, rec = tp / np.arange(1, len(r) + 1), tp / n_gt
    env = np.maximum.accumulate(prec[::-1])[::-1]
    out = {"images": len(samples), "people": n_gt, "AP50": round(float(np.sum(np.diff(rec, prepend=0) * env)), 3),
           "ms_per_image": round(1000 * elapsed / len(samples), 1)}
    for c in (0.25, 0.35, 0.5):
        k = int((r[:, 0] >= c).sum())
        out[f"conf>={c}"] = {"precision": round(float(prec[k - 1]), 3), "recall": round(float(rec[k - 1]), 3)} if k else None
    h, hh = np.array(heights), np.array(hit_heights)
    out["recall_by_height_px@0.35"] = {
        f"{a}-{b}": [round(float(((hh >= a) & (hh < b)).sum() / max(1, ((h >= a) & (h < b)).sum())), 3),
                     int(((h >= a) & (h < b)).sum())]
        for a, b in ((0, 16), (16, 32), (32, 64), (64, 5000))
    }
    return out


if __name__ == "__main__":
    kind, *rest = sys.argv[1:]
    data = load_coco(*rest) if kind == "coco" else load_visdrone(*rest)
    runs = [("yolox_tiny", None), ("yolox_s", None)] + ([("yolox_s", 640)] if kind == "visdrone" else [])
    for name, tile in runs:
        det = PersonDetector(ROOT / "models", name)
        print(json.dumps({"dataset": kind, "model": name, "tile": tile, **evaluate(data, det, tile)}), flush=True)
