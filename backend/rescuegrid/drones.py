"""Multi-drone survey simulation: coverage lanes, battery, separation, return.

The whole flight is simulated when the mission is planned, so the commander
approves exactly the trajectory that will be played back. The same request and
seed always give the same trajectory.

Separation has two layers. Each drone owns a transit and survey altitude, at
least ``LAYER_M`` apart, so level flight cannot conflict. Altitude changes are
only allowed in a cylinder over the base that one drone may hold at a time. It
can be taken only while no other drone is inside, and until it is released
everyone else, level traffic included, hovers outside.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

LAYER_M = 12.0
CONFLICT_H, CONFLICT_V = 25.0, 8.0
CYLINDER_R = 45.0  # radius of the climb and descent cylinder over the base
DT = 1.0


@dataclass(frozen=True)
class DroneSpec:
    """Round numbers for a small quadcopter; not a specific product."""

    speed: float = 12.0  # m/s airspeed
    climb: float = 3.0
    battery_wh: float = 90.0
    cruise_w: float = 210.0
    hover_w: float = 180.0
    climb_w: float = 300.0
    reserve: float = 0.20  # fraction that must remain on landing
    swap_s: float = 180.0
    hfov_deg: float = 70.0


@dataclass(frozen=True)
class SurveyRequest:
    x: float
    y: float
    width: float
    height: float
    base: tuple[float, float]
    drones: int = 3
    altitude: float = 60.0
    overlap: float = 0.2
    seed: int = 1
    wind: float = 3.0  # mean wind in m/s


def lanes(req: SurveyRequest, hfov: float) -> tuple[list[tuple[tuple[float, float], tuple[float, float]]], float]:
    """Parallel strips along the longer side of the rectangle."""
    swath = 2 * req.altitude * math.tan(math.radians(hfov) / 2)
    along_x = req.width >= req.height
    across = req.height if along_x else req.width
    n = max(1, math.ceil((across - swath) / (swath * (1 - req.overlap))) + 1) if across > swath else 1
    step = (across - swath) / (n - 1) if n > 1 else 0
    out = []
    for i in range(n):
        c = swath / 2 + i * step if n > 1 else across / 2
        if along_x:
            out.append(((req.x, req.y + c), (req.x + req.width, req.y + c)))
        else:
            out.append(((req.x + c, req.y), (req.x + c, req.y + req.height)))
    return out, swath


class _Drone:
    def __init__(self, i: int, req: SurveyRequest, spec: DroneSpec, todo):
        self.i, self.spec, self.base = i, spec, req.base
        self.alt = req.altitude + i * LAYER_M
        self.pos = np.array([*req.base, 0.0], float)
        self.energy = spec.battery_wh
        self.state = "queued" if todo else "idle"
        self.todo = list(todo)  # waypoint pairs still to fly
        self.target: tuple[float, float] | None = None
        self.timer = 0.0
        self.sorties = 0
        self.min_energy = spec.battery_wh

    def energy_home(self) -> float:
        """Energy to fly home against the wind and land, with a hover margin."""
        d = math.dist(self.pos[:2], self.base)
        s = self.spec
        return (d / (s.speed * 0.7) * s.cruise_w + (self.pos[2] / s.climb + 60) * s.hover_w) / 3600


def simulate(req: SurveyRequest, spec: DroneSpec = DroneSpec(), max_s: float = 3 * 3600) -> dict:
    if not 1 <= req.drones <= 6:
        raise ValueError("between 1 and 6 drones")
    if not 30 <= req.altitude <= 120:
        raise ValueError("altitude must be between 30 and 120 m")
    if not (100 <= req.width <= 3000 and 100 <= req.height <= 3000):
        raise ValueError("the survey area must be between 100 m and 3 km per side")
    if not 0 <= req.wind <= 7:
        raise ValueError("wind must be between 0 and 7 m/s")
    strips, swath = lanes(req, spec.hfov_deg)
    share = np.array_split(np.arange(len(strips)), req.drones)
    fleet = []
    for i, idx in enumerate(share):
        legs = [strips[j] if k % 2 == 0 else strips[j][::-1] for k, j in enumerate(idx)]
        fleet.append(_Drone(i, req, spec, legs))

    rng = np.random.default_rng(req.seed)
    bearing = rng.uniform(0, 2 * math.pi)
    mean = req.wind * np.array([math.cos(bearing), math.sin(bearing)])
    gust = np.zeros(2)
    res = 10.0
    seen = np.zeros((math.ceil(req.height / res), math.ceil(req.width / res)), bool)
    gx = req.x + (np.arange(seen.shape[1]) + 0.5) * res
    gy = req.y + (np.arange(seen.shape[0]) + 0.5) * res
    tracks: list[list] = [[] for _ in fleet]
    events: list[dict] = []
    pad: int | None = None
    t, min_sep, conflicts = 0.0, math.inf, 0

    def log(d: _Drone, what: str):
        events.append({"t": t, "drone": f"D{d.i + 1}", "event": what})

    def sample(d: _Drone) -> list:
        return [*(round(float(v), 1) for v in d.pos), round(100 * d.energy / spec.battery_wh, 1), d.state]

    def inside(d: _Drone) -> bool:
        return math.dist(d.pos[:2], req.base) < CYLINDER_R

    def clear_for(d: _Drone) -> bool:
        return pad is None and not any(o is not d and o.pos[2] > 0 and inside(o) for o in fleet)

    while t < max_s:
        gust = 0.92 * gust + rng.normal(0, 0.35, 2)
        wind = mean + gust
        for d in fleet:
            power = 0.0
            if d.state == "swap":
                d.timer -= DT
                if d.timer <= 0:
                    d.energy = spec.battery_wh
                    d.state = "queued"
            elif d.state == "queued":
                # Drones that wait to land go first; they are using battery.
                if clear_for(d) and not any(o.state == "hold" for o in fleet):
                    pad, d.state = d.i, "climb"
                    d.sorties += 1
                    log(d, "take-off")
            elif d.state == "climb":
                power = spec.climb_w
                d.pos[2] = min(d.alt, d.pos[2] + spec.climb * DT)
                if d.pos[2] >= d.alt:
                    pad, d.state, d.target = None, "transit", d.todo[0][0]
            elif d.state in ("transit", "survey", "return", "hold"):
                power = spec.cruise_w
                landing = d.state in ("return", "hold")
                goal, before, outside = np.array(d.base if landing else d.target), d.pos.copy(), not inside(d)
                arrived = _advance(d, goal, wind, spec.speed)
                if landing:
                    d.state = "return"
                if inside(d) and pad != d.i and (outside or landing):
                    if landing and clear_for(d):
                        pad = d.i
                    elif landing or pad is not None:
                        d.pos, arrived, power = before, False, spec.hover_w
                        if landing:
                            d.state = "hold"
                if d.state == "survey":
                    r2 = swath / 2
                    seen |= (np.abs(gx - d.pos[0])[None] <= r2) & (np.abs(gy - d.pos[1])[:, None] <= r2)
                need = d.energy_home() + spec.reserve * spec.battery_wh
                if not landing and d.energy <= need:
                    if d.state == "survey":
                        # Resume this strip from here on the next battery.
                        d.todo[0] = ((float(d.pos[0]), float(d.pos[1])), d.todo[0][1])
                    d.state = "return"
                    log(d, "return: battery reserve")
                elif arrived and d.state == "transit":
                    d.state, d.target = "survey", d.todo[0][1]
                elif arrived and d.state == "survey":
                    d.todo.pop(0)
                    if d.todo:
                        d.state, d.target = "transit", d.todo[0][0]
                    else:
                        d.state = "return"
                        log(d, "return: area finished")
                elif arrived:
                    d.state = "descend"
            elif d.state == "descend":
                power = spec.hover_w
                d.pos[2] = max(0.0, d.pos[2] - spec.climb * DT)
                if d.pos[2] <= 0:
                    pad = None
                    log(d, "landed")
                    if d.todo:
                        d.state, d.timer = "swap", spec.swap_s
                    else:
                        d.state = "idle"
            d.energy -= power * DT / 3600
            d.min_energy = min(d.min_energy, d.energy)
            if t % 2 == 0:
                tracks[d.i].append(sample(d))
        air = [d for d in fleet if d.pos[2] > 1]
        for a in range(len(air)):
            for b in range(a + 1, len(air)):
                h = math.dist(air[a].pos[:2], air[b].pos[:2])
                v = abs(air[a].pos[2] - air[b].pos[2])
                min_sep = min(min_sep, math.hypot(h, v))
                conflicts += h < CONFLICT_H and v < CONFLICT_V
        t += DT
        if all(d.state == "idle" for d in fleet):
            break
    for d in fleet:
        tracks[d.i].append(sample(d))  # the end state, whatever the sampling phase
    return {
        "dt": 2 * DT, "duration": t, "swath": round(swath, 1), "lanes": len(strips),
        "strips": [[list(a), list(b)] for a, b in strips],
        "coverage": round(float(seen.mean()), 4), "finished": all(d.state == "idle" for d in fleet),
        "min_separation": None if math.isinf(min_sep) else round(min_sep, 1), "conflicts": int(conflicts),
        "drones": [{"id": f"D{d.i + 1}", "altitude": d.alt, "sorties": d.sorties,
                    "min_battery": round(100 * d.min_energy / spec.battery_wh, 1), "track": tracks[d.i]} for d in fleet],
        "events": events,
    }


def _advance(d: _Drone, goal: np.ndarray, wind: np.ndarray, airspeed: float) -> bool:
    """One step along the straight track; the wind triangle sets ground speed."""
    delta = goal - d.pos[:2]
    dist = float(np.hypot(*delta))
    if dist < 1e-6:
        return True
    u = delta / dist
    along = float(wind @ u)
    cross2 = max(0.0, float(wind @ wind) - along**2)
    ground = max(1.0, math.sqrt(max(0.0, airspeed**2 - cross2)) + along)
    move = min(dist, ground * DT)
    d.pos[:2] += u * move
    return move >= dist - 1e-9
