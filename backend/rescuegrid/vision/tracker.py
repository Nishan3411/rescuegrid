"""Turn per-frame person boxes into one record per person.

With telemetry, boxes are associated on the ground, not in the image. At the
2-3 sampled frames per second used here a moving drone shifts a person by more
than their own width between samples, so image overlap (IoU) is usually zero,
while their ground position hardly moves. A ground track also survives leaving
and re-entering the view, which is what removes duplicates across flight legs.

Without telemetry there is only the image, so a constant-velocity pixel tracker
is used and re-entries cannot be recognised.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linear_sum_assignment

from .camera import GroundFix, radius95

_FAR = 1e6


@dataclass
class Observation:
    frame: int
    t: float
    box: tuple[float, float, float, float]
    score: float
    fix: GroundFix | None = None

    @property
    def centre(self) -> np.ndarray:
        x1, y1, x2, y2 = self.box
        return np.array([(x1 + x2) / 2, (y1 + y2) / 2])

    @property
    def size(self) -> float:
        return float(np.hypot(self.box[2] - self.box[0], self.box[3] - self.box[1]))


@dataclass
class Track:
    id: int
    obs: list[Observation] = field(default_factory=list)

    @property
    def score(self) -> float:
        return max(o.score for o in self.obs)

    @property
    def best(self) -> Observation:
        """Sharpest evidence: confidence weighted by apparent size."""
        return max(self.obs, key=lambda o: o.score * o.size**0.5)

    def position(self) -> tuple[np.ndarray, np.ndarray] | None:
        """Fused ground position and covariance.

        The mean is weighted by inverse variance. The covariance is *not*
        divided by the number of sightings: heading bias and datum offsets are
        shared by all frames, so averaging does not remove them. The best
        single-frame covariance is reported instead.
        """
        fixes = [o.fix for o in self.obs if o.fix]
        if not fixes:
            return None
        w = np.array([1 / np.trace(f.cov) for f in fixes])
        mean = (np.array([[f.x, f.y] for f in fixes]) * w[:, None]).sum(0) / w.sum()
        return mean, min((f.cov for f in fixes), key=np.trace)


class GroundTracker:
    """Nearest-landmark association with a gate that follows the uncertainty."""

    def __init__(self, min_gate: float = 3.0, max_gate: float = 8.0, walk_speed: float = 0.5):
        self.min_gate, self.max_gate, self.walk = min_gate, max_gate, walk_speed
        self.tracks: list[Track] = []

    def update(self, obs: list[Observation]) -> None:
        if not obs:
            return
        cost = np.full((len(obs), len(self.tracks)), _FAR)
        for j, tr in enumerate(self.tracks):
            pos, _ = tr.position()
            for i, o in enumerate(obs):
                gap = o.t - tr.obs[-1].t
                gate = float(np.clip(0.8 * radius95(o.fix.cov) + self.walk * gap, self.min_gate, self.max_gate))
                d = float(np.hypot(o.fix.x - pos[0], o.fix.y - pos[1]))
                if d <= gate:
                    cost[i, j] = d
        _assign(self.tracks, obs, cost)


class PixelTracker:
    """Constant-velocity tracker in image space for footage without telemetry."""

    def __init__(self, max_gap_s: float = 2.0):
        self.max_gap = max_gap_s
        self.tracks: list[Track] = []

    def update(self, obs: list[Observation]) -> None:
        if not obs:
            return
        cost = np.full((len(obs), len(self.tracks)), _FAR)
        for j, tr in enumerate(self.tracks):
            last = tr.obs[-1]
            gap = obs[0].t - last.t
            if gap > self.max_gap:
                continue
            pred = last.centre
            if len(tr.obs) > 1:
                prev = tr.obs[-2]
                pred = pred + (last.centre - prev.centre) / max(last.t - prev.t, 1e-3) * gap
            for i, o in enumerate(obs):
                ratio = o.size / max(last.size, 1e-6)
                d = float(np.hypot(*(o.centre - pred))) / max(o.size, last.size)
                if d < 0.9 and 0.5 < ratio < 2.0:
                    cost[i, j] = d
        _assign(self.tracks, obs, cost)


def _assign(tracks: list[Track], obs: list[Observation], cost: np.ndarray) -> None:
    """Optimal one-to-one matching; unmatched observations start new tracks."""
    matched = set()
    if cost.size:
        for i, j in zip(*linear_sum_assignment(cost)):
            if cost[i, j] < _FAR:
                tracks[j].obs.append(obs[i])
                matched.add(i)
    for i, o in enumerate(obs):
        if i not in matched:
            tracks.append(Track(len(tracks) + 1, [o]))


def merge_duplicates(tracks: list[Track], gate: float = 3.0) -> list[Track]:
    """Join ground tracks that ended up on the same spot.

    Two tracks seen together in one frame are different people and never merge.
    """
    out: list[Track] = []
    for tr in sorted(tracks, key=lambda t: -len(t.obs)):
        pos = tr.position()
        frames = {o.frame for o in tr.obs}
        for keep in out:
            kpos = keep.position()
            if pos and kpos and np.hypot(*(pos[0] - kpos[0])) <= gate and not frames & {o.frame for o in keep.obs}:
                keep.obs = sorted(keep.obs + tr.obs, key=lambda o: o.t)
                break
        else:
            out.append(tr)
    return out
