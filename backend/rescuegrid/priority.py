"""Transparent rescue priority: a weighted average of seven factors in [0, 1].

    score = 100 * sum(w_k * f_k) / sum(w_k)

Every factor and its contribution is returned with the score, so an operator can
see why one incident outranks another. The weights are policy choices that the
command team can change; they are not learned and not clinically validated.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

DEFAULT_WEIGHTS = {
    "exposure": 3.0,
    "depth": 2.0,
    "rising": 2.0,
    "vulnerability": 3.0,
    "people": 2.0,
    "isolation": 1.0,
    "waiting": 1.5,
}

DESCRIPTIONS = {
    "exposure": "Where the people are: in water 1.0, on a vehicle or tree 0.8, on a roof 0.4, on dry ground 0.1",
    "depth": "Water depth at the location now, 2 m or more counts as 1.0",
    "rising": "Rise expected in the next 3 hours, 1 m or more counts as 1.0",
    "vulnerability": "Medical emergency 1.0, children or elderly 0.6, none reported 0.0",
    "people": "1 - exp(-n / 4) for n people",
    "isolation": "1.0 when no road vehicle can reach the location",
    "waiting": "Hours since the first sighting, 6 h or more counts as 1.0",
}

EXPOSURE = {"in_water": 1.0, "on_vehicle": 0.8, "on_roof": 0.4, "on_ground": 0.1}
VULNERABILITY = {"medical": 1.0, "vulnerable": 0.6, "none": 0.0}


@dataclass(frozen=True)
class Situation:
    exposure: str
    depth_now: float
    depth_later: float
    vulnerability: str
    people: int
    vehicle_reachable: bool
    waiting_h: float


def validate_weights(weights: dict[str, float]) -> dict[str, float]:
    if set(weights) != set(DEFAULT_WEIGHTS):
        raise ValueError(f"weights must contain exactly: {', '.join(DEFAULT_WEIGHTS)}")
    clean = {k: float(weights[k]) for k in DEFAULT_WEIGHTS}
    if any(not math.isfinite(v) or not 0 <= v <= 10 for v in clean.values()):
        raise ValueError("each weight must be between 0 and 10")
    if sum(clean.values()) <= 0:
        raise ValueError("at least one weight must be positive")
    return clean


def factors(s: Situation) -> dict[str, float]:
    def unit(v: float) -> float:
        return min(1.0, max(0.0, v))

    return {
        "exposure": EXPOSURE[s.exposure],
        "depth": unit(s.depth_now / 2.0),
        "rising": unit(s.depth_later - s.depth_now),
        "vulnerability": VULNERABILITY[s.vulnerability],
        "people": 1 - math.exp(-max(0, s.people) / 4),
        "isolation": 0.0 if s.vehicle_reachable else 1.0,
        "waiting": unit(s.waiting_h / 6.0),
    }


def score(s: Situation, weights: dict[str, float] = DEFAULT_WEIGHTS) -> dict:
    f, total = factors(s), sum(weights.values())
    parts = {k: 100 * weights[k] * f[k] / total for k in f}
    return {
        "score": round(sum(parts.values()), 1),
        "factors": {k: round(v, 3) for k, v in f.items()},
        "contributions": {k: round(v, 1) for k, v in parts.items()},
    }
