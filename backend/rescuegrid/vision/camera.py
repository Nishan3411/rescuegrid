"""Pinhole camera model and pixel-to-ground geolocation with uncertainty.

Frames: the world is local east/north/up in metres. ``yaw`` is the heading of
the optical axis clockwise from north, ``pitch`` its elevation angle (negative
looks down, -90 is nadir) and ``roll`` is clockwise about the optical axis, as
reported by a gimbal. Lens distortion is not modelled.
"""

from __future__ import annotations

import math
from bisect import bisect_left
from dataclasses import dataclass, field, replace

import numpy as np

CHI2_95_2DOF = 5.991


@dataclass(frozen=True)
class Intrinsics:
    width: int
    height: int
    hfov_deg: float

    @property
    def f(self) -> float:
        return self.width / 2 / math.tan(math.radians(self.hfov_deg) / 2)


@dataclass(frozen=True)
class Pose:
    x: float
    y: float
    z: float  # metres, same vertical datum as the terrain
    yaw: float  # degrees
    pitch: float
    roll: float = 0.0


@dataclass(frozen=True)
class PoseSigma:
    """One-sigma errors of the pose and of the surface model."""

    xy: float = 1.5
    z: float = 1.5
    yaw: float = 1.5
    pitch: float = 0.6
    roll: float = 0.6
    pixel: float = 3.0
    surface: float = 1.0


def axes(p: Pose) -> np.ndarray:
    """Rows: right, down, forward unit vectors in world coordinates."""
    yaw, pitch, roll = map(math.radians, (p.yaw, p.pitch, p.roll))
    f0 = np.array([math.sin(yaw), math.cos(yaw), 0.0])
    r0 = np.array([math.cos(yaw), -math.sin(yaw), 0.0])
    up0 = np.array([0.0, 0.0, 1.0])
    forward = math.cos(pitch) * f0 + math.sin(pitch) * up0
    up = -math.sin(pitch) * f0 + math.cos(pitch) * up0
    right = math.cos(roll) * r0 - math.sin(roll) * up
    up = math.cos(roll) * up + math.sin(roll) * r0
    return np.stack([right, -up, forward])


def project(p: Pose, k: Intrinsics, pts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """World points to pixels. Returns (n, 2) pixels and depth along the axis."""
    cam = (np.atleast_2d(pts) - (p.x, p.y, p.z)) @ axes(p).T
    z = cam[:, 2]
    with np.errstate(divide="ignore", invalid="ignore"):
        px = cam[:, :2] / z[:, None] * k.f + (k.width / 2, k.height / 2)
    return px, z


def pixel_ray(p: Pose, k: Intrinsics, u: float, v: float) -> np.ndarray:
    d = np.array([(u - k.width / 2) / k.f, (v - k.height / 2) / k.f, 1.0]) @ axes(p)
    return d / np.linalg.norm(d)


class Surface:
    """Height grid (ground or roofs) with a water level, sampled for ray casting."""

    def __init__(self, z: np.ndarray, x0: float, y0: float, res: float):
        self.z, self.x0, self.y0, self.res = z, x0, y0, res

    def height(self, x: float, y: float) -> float | None:
        c, r = int((x - self.x0) / self.res), int((y - self.y0) / self.res)
        if 0 <= r < self.z.shape[0] and 0 <= c < self.z.shape[1]:
            return float(self.z[r, c])
        return None

    def intersect(self, origin: np.ndarray, d: np.ndarray, max_range: float = 400.0) -> np.ndarray | None:
        """First point where the ray goes below the surface."""
        if d[2] >= -1e-3:
            return None
        step, s = self.res / 2, 0.0
        while s < max_range:
            q = origin + d * s
            h = self.height(q[0], q[1])
            if h is None:
                return None
            if q[2] <= h:
                lo, hi = max(0.0, s - step), s
                for _ in range(12):
                    mid = (lo + hi) / 2
                    q = origin + d * mid
                    h = self.height(q[0], q[1])
                    if h is not None and q[2] <= h:
                        hi = mid
                    else:
                        lo = mid
                return origin + d * hi
            s += step
        return None


@dataclass
class GroundFix:
    x: float
    y: float
    z: float
    cov: np.ndarray = field(repr=False)
    slant: float = 0.0

    @property
    def radius95(self) -> float:
        """Radius of a circle that contains the 95 % error ellipse."""
        return radius95(self.cov)


def radius95(cov: np.ndarray) -> float:
    return math.sqrt(CHI2_95_2DOF * float(np.linalg.eigvalsh(cov)[-1]))


def _on_plane(p: Pose, k: Intrinsics, u: float, v: float, z: float) -> np.ndarray:
    d = pixel_ray(p, k, u, v)
    s = (z - p.z) / min(d[2], -1e-3)
    return np.array([p.x + d[0] * s, p.y + d[1] * s])


def geolocate(p: Pose, k: Intrinsics, u: float, v: float, surface: Surface,
              sigma: PoseSigma = PoseSigma(), max_range: float = 400.0) -> GroundFix | None:
    """Intersect a pixel ray with the surface and propagate errors to first order.

    The Jacobian is taken on the horizontal plane through the hit point, so the
    ellipse does not know about nearby roof edges, where a small angular error
    can move the true point by a whole building.
    """
    hit = surface.intersect(np.array([p.x, p.y, p.z]), pixel_ray(p, k, u, v), max_range)
    if hit is None:
        return None
    z = float(hit[2])
    base = _on_plane(p, k, u, v, z)

    def grad(moved: np.ndarray, h: float) -> np.ndarray:
        return (moved - base) / h

    cols = [
        (np.array([1.0, 0.0]), sigma.xy),
        (np.array([0.0, 1.0]), sigma.xy),
        (grad(_on_plane(replace(p, z=p.z + 0.1), k, u, v, z), 0.1), math.hypot(sigma.z, sigma.surface)),
        (grad(_on_plane(replace(p, yaw=p.yaw + 0.05), k, u, v, z), 0.05), sigma.yaw),
        (grad(_on_plane(replace(p, pitch=p.pitch + 0.05), k, u, v, z), 0.05), sigma.pitch),
        (grad(_on_plane(replace(p, roll=p.roll + 0.05), k, u, v, z), 0.05), sigma.roll),
        (grad(_on_plane(p, k, u + 0.5, v, z), 0.5), sigma.pixel),
        (grad(_on_plane(p, k, u, v + 0.5, z), 0.5), sigma.pixel),
    ]
    cov = sum(np.outer(g, g) * s * s for g, s in cols)
    return GroundFix(float(hit[0]), float(hit[1]), z, cov, float(np.linalg.norm(hit - (p.x, p.y, p.z))))


class TelemetryError(ValueError):
    pass


class Telemetry:
    """Time-stamped poses with linear interpolation (yaw across the 360 wrap)."""

    MAX_GAP = 1.0  # seconds

    def __init__(self, t: list[float], poses: list[Pose], sigma: PoseSigma, intrinsics: Intrinsics):
        if len(t) < 2 or any(b <= a for a, b in zip(t, t[1:])):
            raise TelemetryError("telemetry needs at least two samples with increasing time")
        self.t, self.poses, self.sigma, self.intrinsics = t, poses, sigma, intrinsics

    def at(self, t: float) -> Pose | None:
        i = bisect_left(self.t, t)
        if i == 0:
            return self.poses[0] if self.t[0] - t <= self.MAX_GAP else None
        if i == len(self.t):
            return self.poses[-1] if t - self.t[-1] <= self.MAX_GAP else None
        a, b = self.poses[i - 1], self.poses[i]
        if self.t[i] - self.t[i - 1] > self.MAX_GAP * 5:
            return None
        w = (t - self.t[i - 1]) / (self.t[i] - self.t[i - 1])
        turn = (b.yaw - a.yaw + 180) % 360 - 180

        def mix(m, n):
            return m + (n - m) * w

        return Pose(mix(a.x, b.x), mix(a.y, b.y), mix(a.z, b.z), (a.yaw + turn * w) % 360,
                    mix(a.pitch, b.pitch), mix(a.roll, b.roll))

    @classmethod
    def from_json(cls, d: dict, frame, width: int, height: int) -> Telemetry:
        """Parse the documented telemetry format. Raises TelemetryError on bad input."""
        try:
            hfov = float(d["camera"]["hfov_deg"])
            if not 5 <= hfov <= 150:
                raise TelemetryError("camera.hfov_deg must be between 5 and 150")
            raw = d.get("sigma", {})
            known = {f: float(raw[f]) for f in PoseSigma.__dataclass_fields__ if f in raw}
            if any(not 0 < v < 1000 for v in known.values()):
                raise TelemetryError("sigma values must be positive")
            samples = d["samples"]
            if not isinstance(samples, list) or len(samples) > 20_000:
                raise TelemetryError("samples must be a list of at most 20000 entries")
            t, poses = [], []
            for s in samples:
                vals = [float(s[key]) for key in ("t", "lat", "lon", "alt", "yaw", "pitch")]
                roll = float(s.get("roll", 0.0))
                if not all(map(math.isfinite, [*vals, roll])):
                    raise TelemetryError("telemetry contains a non-finite number")
                x, y = frame.to_local(vals[1], vals[2])
                if not frame.contains(x, y):
                    raise TelemetryError("telemetry leaves the mapped area")
                t.append(vals[0])
                poses.append(Pose(x, y, vals[3], vals[4] % 360, vals[5], roll))
        except (KeyError, TypeError, ValueError) as e:
            if isinstance(e, TelemetryError):
                raise
            raise TelemetryError(f"malformed telemetry: {e!r}") from e
        return cls(t, poses, PoseSigma(**known), Intrinsics(width, height, hfov))
