"""Footage pipeline: video -> sampled frames -> boxes -> tracks -> ground positions."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

from ..flood import FloodModel
from ..world import World
from .camera import Surface, Telemetry, TelemetryError, geolocate, radius95
from .detector import PersonDetector
from .tracker import GroundTracker, Observation, PixelTracker, Track, merge_duplicates


class FootageError(ValueError):
    pass


@dataclass
class PipelineConfig:
    sample_fps: float = 2.0
    confidence: float = 0.35
    tile: int = 640
    min_hits: int = 3
    max_seconds: float = 180.0
    max_side: int = 1920


@dataclass
class Candidate:
    """One tracked person, waiting for a human decision."""

    track: int
    score: float
    mean_score: float
    sightings: int
    t_first: float
    t_last: float
    t_best: float
    box: list[float]
    x: float | None
    y: float | None
    radius95: float | None
    water_depth: float | None
    crop: bytes = field(repr=False)
    trail: list[dict] = field(repr=False, default_factory=list)


@dataclass
class PipelineResult:
    candidates: list[Candidate]
    frames: int
    boxes: int
    dropped_tracks: int
    unlocated_boxes: int
    duration: float
    size: tuple[int, int]


def video_info(path: Path) -> tuple[float, float, int, int]:
    cap = cv2.VideoCapture(str(path))
    try:
        fps, n = cap.get(cv2.CAP_PROP_FPS), cap.get(cv2.CAP_PROP_FRAME_COUNT)
        w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        ok, _ = cap.read()
    finally:
        cap.release()
    if not ok or w < 64 or h < 64 or w * h > 3840 * 2160:
        raise FootageError("the file could not be decoded as a video of at most 3840x2160")
    if not 1 <= fps <= 240:
        fps = 25.0
    return fps, max(0.0, n / fps), w, h


def sample_frames(path: Path, sample_fps: float, max_seconds: float):
    """Yield (index, seconds, frame). Decodes sequentially: seeking is unreliable."""
    fps = video_info(path)[0]
    cap = cv2.VideoCapture(str(path))
    step, nxt, i, k = 1 / sample_fps, 0.0, 0, 0
    try:
        while True:
            t = i / fps
            if t > max_seconds or not cap.grab():
                return
            if t + 1e-6 >= nxt:
                ok, img = cap.retrieve()
                if ok:
                    yield k, t, img
                    k += 1
                nxt += step
            i += 1
    finally:
        cap.release()


def build_surface(world: World, flood: FloodModel, cx: float, cy: float, stage: float, half: float) -> Surface:
    z, roof, x0, y0 = world.surface_patch(cx, cy, half, 1.0)
    water = flood.water_z_at(cx, cy, stage)
    wet = np.zeros_like(roof)
    n = z.shape[0]
    xs = x0 + (np.arange(n) + 0.5)
    ys = y0 + (np.arange(n) + 0.5)
    gx, gy = np.meshgrid(xs, ys)
    wet = flood.fill_stage[world.cell(gx, gy)] < stage
    z = np.where(wet & (z < water), water, z)
    return Surface(z, x0, y0, 1.0)


def process(path: Path, detector: PersonDetector, world: World, flood: FloodModel, stage: float,
            telemetry: Telemetry | None = None, cfg: PipelineConfig | None = None,
            progress: Callable[[float], None] | None = None) -> PipelineResult:
    cfg = cfg or PipelineConfig()
    _, duration, w, h = video_info(path)
    duration = min(duration, cfg.max_seconds)
    scale = min(1.0, cfg.max_side / max(w, h))
    surface = None
    if telemetry:
        xs = [p.x for p in telemetry.poses]
        ys = [p.y for p in telemetry.poses]
        half = min(900.0, max(max(xs) - min(xs), max(ys) - min(ys)) / 2 + 250)
        surface = build_surface(world, flood, (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, stage, half)
    tracker = GroundTracker() if telemetry else PixelTracker()
    boxes = frames = unlocated = 0
    crops: dict[int, tuple[float, bytes]] = {}

    for idx, t, img in sample_frames(path, cfg.sample_fps, cfg.max_seconds):
        frames += 1
        small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else img
        det = detector.detect(small, conf=cfg.confidence, tile=cfg.tile)
        det[:, :4] /= scale
        boxes += len(det)
        pose = telemetry.at(t) if telemetry else None
        obs = []
        for x1, y1, x2, y2, s in det.tolist():
            fix = None
            if telemetry:
                # Feet (or the waterline of a wading person) touch the surface.
                fix = geolocate(pose, telemetry.intrinsics, (x1 + x2) / 2, y2, surface, telemetry.sigma) if pose else None
                if fix is None or not world.frame.contains(fix.x, fix.y):
                    unlocated += 1
                    continue
            obs.append(Observation(idx, t, (x1, y1, x2, y2), s, fix))
        tracker.update(obs)
        for tr in tracker.tracks:
            o = tr.obs[-1]
            if o.frame == idx:
                q = o.score * o.size**0.5
                if q > crops.get(tr.id, (0, b""))[0]:
                    crops[tr.id] = (q, _crop(img, o.box))
        if progress and duration:
            progress(min(0.99, t / duration))

    tracks = merge_duplicates(tracker.tracks) if telemetry else tracker.tracks
    good = [tr for tr in tracks if len(tr.obs) >= cfg.min_hits]
    out = [_candidate(tr, crops, flood, stage) for tr in good]
    out.sort(key=lambda c: -c.score)
    return PipelineResult(out, frames, boxes, len(tracks) - len(good), unlocated, duration, (w, h))


def _candidate(tr: Track, crops, flood: FloodModel, stage: float) -> Candidate:
    pos, best = tr.position(), tr.best
    x = y = r = depth = None
    if pos:
        (x, y), r = map(float, pos[0]), radius95(pos[1])
        depth = flood.depth_at(x, y, stage)
    return Candidate(
        track=tr.id, score=tr.score, mean_score=float(np.mean([o.score for o in tr.obs])), sightings=len(tr.obs),
        t_first=tr.obs[0].t, t_last=tr.obs[-1].t, t_best=best.t, box=[round(v, 1) for v in best.box],
        x=x, y=y, radius95=r, water_depth=depth, crop=crops[tr.id][1],
        trail=[{"t": round(o.t, 2), "box": [round(v) for v in o.box], "s": round(o.score, 2)} for o in tr.obs],
    )


def _crop(img: np.ndarray, box, size: int = 240) -> bytes:
    """JPEG evidence tile centred on the person, with the box drawn."""
    h, w = img.shape[:2]
    x1, y1, x2, y2 = box
    side = max(x2 - x1, y2 - y1) * 2.2
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    side = min(side, w, h)
    a, b = int(np.clip(cx - side / 2, 0, w - side)), int(np.clip(cy - side / 2, 0, h - side))
    n = max(2, int(side))
    tile = cv2.resize(img[b:b + n, a:a + n], (size, size), interpolation=cv2.INTER_CUBIC)
    k = size / n
    p, q = (int((x1 - a) * k), int((y1 - b) * k)), (int((x2 - a) * k), int((y2 - b) * k))
    cv2.rectangle(tile, p, q, (20, 20, 20), 3)
    cv2.rectangle(tile, p, q, (60, 200, 255), 1)
    return cv2.imencode(".jpg", tile, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()


def load_telemetry(path: Path, world: World, video: Path) -> tuple[Telemetry, dict]:
    try:
        raw = json.loads(path.read_text())
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        raise TelemetryError("telemetry is not valid JSON") from e
    if not isinstance(raw, dict):
        raise TelemetryError("telemetry must be a JSON object")
    _, _, w, h = video_info(video)
    return Telemetry.from_json(raw, world.frame, w, h), raw
