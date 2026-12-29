"""Person detection with YOLOX (Apache-2.0, Megvii) through ONNX Runtime."""

from __future__ import annotations

import hashlib
import threading
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

PERSON = 0  # COCO class index


@dataclass(frozen=True)
class ModelSpec:
    file: str
    size: int
    sha256: str
    url: str


_REL = "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/"
_SHA = {
    "yolox_nano": "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d",
    "yolox_tiny": "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7",
    "yolox_s": "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063",
}
MODELS = {
    name: ModelSpec(f"{name}.onnx", size, _SHA[name], f"{_REL}{name}.onnx")
    for name, size in (("yolox_nano", 416), ("yolox_tiny", 416), ("yolox_s", 640))
}


class ModelMissing(RuntimeError):
    pass


def nms(boxes: np.ndarray, scores: np.ndarray, iou: float) -> np.ndarray:
    """Greedy non-maximum suppression on xyxy boxes; returns kept indices."""
    order = scores.argsort()[::-1]
    area = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
    keep = []
    while order.size:
        i, rest = order[0], order[1:]
        keep.append(i)
        xy1 = np.maximum(boxes[i, :2], boxes[rest, :2])
        xy2 = np.minimum(boxes[i, 2:], boxes[rest, 2:])
        inter = np.prod(np.clip(xy2 - xy1, 0, None), axis=1)
        smaller = np.minimum(area[i], area[rest])
        # A person cut by a tile border gives a box contained in the full one, so
        # near-complete containment also counts as a duplicate.
        dup = (inter / (area[i] + area[rest] - inter + 1e-9) > iou) | (inter / (smaller + 1e-9) > 0.8)
        order = rest[~dup]
    return np.array(keep, int)


def tiles(width: int, height: int, tile: int, overlap: float = 0.2) -> list[tuple[int, int, int, int]]:
    """Tile rectangles that cover the frame completely."""

    def starts(length: int) -> list[int]:
        if length <= tile:
            return [0]
        n = int(np.ceil((length - tile) / (tile * (1 - overlap)))) + 1
        return [round(i * (length - tile) / (n - 1)) for i in range(n)]

    return [(x, y, min(x + tile, width), min(y + tile, height)) for y in starts(height) for x in starts(width)]


class PersonDetector:
    def __init__(self, model_dir: Path, name: str = "yolox_s", threads: int = 4, verify: bool = True):
        import onnxruntime as ort

        spec = MODELS[name]
        path = Path(model_dir) / spec.file
        if not path.exists():
            raise ModelMissing(f"{path} not found. Run: python scripts/fetch_model.py")
        if verify and hashlib.sha256(path.read_bytes()).hexdigest() != spec.sha256:
            raise ModelMissing(f"{path} does not match the pinned SHA-256")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        self.session = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])
        self.input = self.session.get_inputs()[0].name
        self.name, self.size = name, spec.size
        self._lock = threading.Lock()
        grids, strides = [], []
        for s in (8, 16, 32):
            n = self.size // s
            xv, yv = np.meshgrid(np.arange(n), np.arange(n))
            grids.append(np.stack([xv, yv], 2).reshape(-1, 2))
            strides.append(np.full((n * n, 1), s))
        self._grid, self._stride = np.concatenate(grids), np.concatenate(strides)

    def _infer(self, bgr: np.ndarray, conf: float) -> np.ndarray:
        h, w = bgr.shape[:2]
        r = min(self.size / h, self.size / w)
        canvas = np.full((self.size, self.size, 3), 114, np.uint8)
        nw, nh = round(w * r), round(h * r)
        canvas[:nh, :nw] = cv2.resize(bgr, (nw, nh), interpolation=cv2.INTER_LINEAR)
        blob = canvas.transpose(2, 0, 1)[None].astype(np.float32)
        with self._lock:
            out = self.session.run(None, {self.input: blob})[0][0]
        score = out[:, 4] * out[:, 5 + PERSON]
        # Person must be the winning class, otherwise animals leak through.
        ok = (score >= conf) & (out[:, 5:].argmax(1) == PERSON)
        if not ok.any():
            return np.zeros((0, 5), np.float32)
        out, score = out[ok], score[ok]
        c = (out[:, :2] + self._grid[ok]) * self._stride[ok]
        wh = np.exp(out[:, 2:4]) * self._stride[ok]
        b = np.concatenate([c - wh / 2, c + wh / 2], 1) / r
        b[:, [0, 2]] = b[:, [0, 2]].clip(0, w)
        b[:, [1, 3]] = b[:, [1, 3]].clip(0, h)
        return np.column_stack([b, score])

    def detect(self, bgr: np.ndarray, conf: float = 0.35, iou: float = 0.5, tile: int | None = None) -> np.ndarray:
        """Return an (n, 5) array of x1, y1, x2, y2, score in image pixels."""
        h, w = bgr.shape[:2]
        found = [self._infer(bgr, conf)]
        if tile and max(h, w) > tile:
            for x1, y1, x2, y2 in tiles(w, h, tile):
                d = self._infer(bgr[y1:y2, x1:x2], conf)
                d[:, [0, 2]] += x1
                d[:, [1, 3]] += y1
                found.append(d)
        det = np.concatenate(found)
        return det[nms(det[:, :4], det[:, 4], iou)] if len(det) else det
