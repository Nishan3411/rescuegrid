"""Assign incidents to teams under capacity limits, then order each team's stops.

Assignment is a generalised assignment problem solved as a mixed-integer
programme (HiGHS through scipy). ``value[t][i]`` is the incident priority
discounted by travel time; the programme maximises total value subject to

* each incident goes to at most one team,
* people carried per team <= seats, medical cases <= medical kits,
* stops per team <= ``max_stops``.

The greedy baseline is what a dispatcher would do by hand: take incidents in
priority order and send the best team that still has room.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from itertools import permutations

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp

#: Travel time after which an incident is worth 1/e of its priority to a team.
TIME_SCALE_S = 45 * 60.0
SERVICE_S = 5 * 60.0


@dataclass(frozen=True)
class TeamCap:
    id: str
    seats: int
    kits: int
    max_stops: int = 4


@dataclass(frozen=True)
class Need:
    id: str
    priority: float
    people: int
    kits: int = 0


@dataclass
class Assignment:
    stops: dict[str, list[str]]
    unassigned: dict[str, str]
    value: float
    method: str
    optimal: bool


def value_matrix(teams: list[TeamCap], needs: list[Need], travel: np.ndarray) -> np.ndarray:
    pr = np.array([n.priority for n in needs], float).reshape(1, -1)
    # A zero-priority incident must still be preferred to leaving people behind.
    return np.where(np.isfinite(travel), np.maximum(pr, 1.0) * np.exp(-np.where(np.isfinite(travel), travel, 0) / TIME_SCALE_S), 0.0)


def _feasible(team: TeamCap, need: Need, travel: float) -> bool:
    return math.isfinite(travel) and need.people <= team.seats and need.kits <= team.kits


def _explain(teams, needs, travel, assigned: set[str]) -> dict[str, str]:
    out = {}
    for i, n in enumerate(needs):
        if n.id in assigned:
            continue
        if not np.isfinite(travel[:, i]).any():
            out[n.id] = "no available team can reach this location"
        elif not any(_feasible(t, n, travel[k, i]) for k, t in enumerate(teams)):
            out[n.id] = "larger than the seats or kits of every team that can reach it"
        else:
            out[n.id] = "no capacity left in this round"
    return out


def greedy(teams: list[TeamCap], needs: list[Need], travel: np.ndarray) -> Assignment:
    v = value_matrix(teams, needs, travel)
    seats = [t.seats for t in teams]
    kits = [t.kits for t in teams]
    stops: dict[str, list[str]] = {t.id: [] for t in teams}
    total, done = 0.0, set()
    for i in sorted(range(len(needs)), key=lambda i: (-needs[i].priority, needs[i].id)):
        n = needs[i]
        ok = [k for k, t in enumerate(teams) if math.isfinite(travel[k, i]) and n.people <= seats[k]
              and n.kits <= kits[k] and len(stops[t.id]) < t.max_stops]
        if not ok:
            continue
        k = max(ok, key=lambda k: v[k, i])
        seats[k] -= n.people
        kits[k] -= n.kits
        stops[teams[k].id].append(n.id)
        done.add(n.id)
        total += v[k, i]
    return Assignment(stops, _explain(teams, needs, travel, done), float(total), "greedy", False)


def optimise(teams: list[TeamCap], needs: list[Need], travel: np.ndarray, time_limit: float = 5.0) -> Assignment:
    if not teams or not needs:
        return Assignment({t.id: [] for t in teams}, {n.id: "no team available" for n in needs}, 0.0, "milp", True)
    nt, ni = len(teams), len(needs)
    v = value_matrix(teams, needs, travel)
    ub = np.array([[_feasible(t, n, travel[k, i]) for i, n in enumerate(needs)] for k, t in enumerate(teams)], float)
    rows, hi = [], []
    for i in range(ni):  # each incident at most once
        m = np.zeros((nt, ni))
        m[:, i] = 1
        rows.append(m.ravel())
        hi.append(1)
    for k, t in enumerate(teams):
        for coef, limit in (([n.people for n in needs], t.seats), ([n.kits for n in needs], t.kits),
                            (np.ones(ni), t.max_stops)):
            m = np.zeros((nt, ni))
            m[k] = coef
            rows.append(m.ravel())
            hi.append(limit)
    r = milp(-v.ravel(), integrality=np.ones(nt * ni), bounds=Bounds(0, ub.ravel()),
             constraints=LinearConstraint(np.array(rows), -np.inf, hi), options={"time_limit": time_limit})
    base = greedy(teams, needs, travel)
    if r.x is None or -r.fun < base.value - 1e-9:
        # Only possible when the time limit stops the solver early.
        return Assignment(base.stops, base.unassigned, base.value, "greedy (solver hit its time limit)", False)
    x = np.round(r.x.reshape(nt, ni)).astype(bool)
    stops = {t.id: [needs[i].id for i in np.flatnonzero(x[k])] for k, t in enumerate(teams)}
    done = {i for s in stops.values() for i in s}
    return Assignment(stops, _explain(teams, needs, travel, done), float(v[x].sum()), "milp", r.status == 0)


def order_stops(start: np.ndarray, between: np.ndarray, weights: list[float]) -> tuple[list[int], float]:
    """Exact visiting order that minimises priority-weighted arrival time.

    ``start[i]`` is the time from the base to stop i. Exhaustive search is fine
    because a team has at most a handful of stops (4! = 24).
    """
    n = len(weights)
    if n > 7:
        raise ValueError("exhaustive ordering is limited to 7 stops")
    best, best_cost = list(range(n)), math.inf
    for p in permutations(range(n)):
        t, cost = 0.0, 0.0
        for a, i in enumerate(p):
            t += start[i] if a == 0 else between[p[a - 1], i] + SERVICE_S
            cost += max(weights[i], 1.0) * t
            if cost >= best_cost:
                break
        if cost < best_cost:
            best, best_cost = list(p), cost
    return best, best_cost
