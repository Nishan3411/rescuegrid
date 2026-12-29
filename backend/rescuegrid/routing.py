"""Shortest paths on the flooded road graph: Dijkstra, A*, and route objects."""

from __future__ import annotations

import heapq
import math
from dataclasses import dataclass

import numpy as np

from .world import RoadNetwork

#: Wading or walking the last metres between the road and a casualty (m/s).
OFFROAD_SPEED = 0.7


@dataclass(frozen=True)
class Mode:
    """How a team moves for a given water depth on a road edge.

    ``shallow``: depth up to which the road is treated as dry.
    ``deep``: depth above which the regime changes (blocked, or afloat).
    """

    name: str
    dry_factor: float
    shallow: float
    deep: float
    shallow_speed: float  # m/s at depth == deep, in the wading band
    deep_speed: float  # m/s above ``deep``; 0 means impassable


# Thresholds are planning assumptions. 0.3 m of moving water can float a car;
# the vehicle here is a high-clearance truck and the boat is towed until launch.
VEHICLE = Mode("vehicle", 1.0, 0.10, 0.50, 5 / 3.6, 0.0)
BOAT = Mode("boat", 0.8, 0.10, 0.50, 4 / 3.6, 12 / 3.6)
MODES = {m.name: m for m in (VEHICLE, BOAT)}


def edge_times(net: RoadNetwork, depth: np.ndarray, mode: Mode) -> np.ndarray:
    """Seconds to traverse each edge; ``inf`` when the mode cannot use it."""
    dry = net.speed * mode.dry_factor
    frac = np.clip((depth - mode.shallow) / (mode.deep - mode.shallow), 0, 1)
    slow = np.minimum(mode.shallow_speed, dry)
    speed = dry + (slow - dry) * frac
    if mode.deep_speed > 0:
        speed = np.where(depth > mode.deep, mode.deep_speed, speed)
        return net.length / speed
    return np.where(depth > mode.deep, np.inf, net.length / speed)


@dataclass
class SearchResult:
    cost: float
    edges: list[int]
    nodes: list[int]
    expanded: int


def _unwind(prev: dict, src: int, dst: int) -> tuple[list[int], list[int]]:
    nodes, edges = [dst], []
    while nodes[-1] != src:
        p, e = prev[nodes[-1]]
        nodes.append(p)
        edges.append(e)
    return nodes[::-1], edges[::-1]


def dijkstra(net: RoadNetwork, cost: np.ndarray, src: int, dst: int) -> SearchResult | None:
    return _search(net, cost, src, dst, None)


def astar(net: RoadNetwork, cost: np.ndarray, src: int, dst: int) -> SearchResult | None:
    """A* with a straight-line bound scaled by the fastest edge.

    ``rate`` is the smallest seconds-per-straight-metre of any usable edge, so
    ``rate * distance`` never exceeds the true remaining cost and satisfies the
    triangle inequality. The heuristic is therefore consistent and the result
    is optimal without reopening nodes.
    """
    usable = np.isfinite(cost) & (net.chord > 0)
    if not usable.any():
        return None if src != dst else SearchResult(0.0, [], [src], 0)
    # The margin keeps the bound admissible after floating-point rounding.
    rate = float(np.min(cost[usable] / net.chord[usable])) * (1 - 1e-9)
    h = (np.hypot(*(net.nodes - net.nodes[dst]).T) * rate).tolist()
    return _search(net, cost, src, dst, h)


def _search(net, cost, src, dst, h) -> SearchResult | None:
    adj, w = net.adjacency, cost.tolist() if isinstance(cost, np.ndarray) else cost
    inf = math.inf
    dist, prev, done = {src: 0.0}, {}, set()
    heap = [(h[src] if h else 0.0, src)]
    while heap:
        _, n = heapq.heappop(heap)
        if n in done:
            continue
        done.add(n)
        if n == dst:
            nodes, edges = _unwind(prev, src, dst)
            return SearchResult(dist[dst], edges, nodes, len(done))
        d = dist[n]
        for m, e in adj[n]:
            c = w[e]
            if c == inf or m in done:
                continue
            nd = d + c
            if nd < dist.get(m, inf):
                dist[m] = nd
                prev[m] = (n, e)
                heapq.heappush(heap, (nd + h[m] if h else nd, m))
    return None


def distances_from(net: RoadNetwork, cost: np.ndarray, src: int) -> np.ndarray:
    """Single-source shortest times to every node (``inf`` if unreachable)."""
    adj, w, inf = net.adjacency, cost.tolist(), math.inf
    dist = [inf] * len(net.nodes)
    dist[src] = 0.0
    heap = [(0.0, src)]
    while heap:
        d, n = heapq.heappop(heap)
        if d > dist[n]:
            continue
        for m, e in adj[n]:
            nd = d + w[e]
            if nd < dist[m]:
                dist[m] = nd
                heapq.heappush(heap, (nd, m))
    return np.array(dist)


def trace(net: RoadNetwork, cost: np.ndarray, depth: np.ndarray, r: SearchResult) -> dict:
    """Polyline with cumulative time, distance and water depth for playback."""
    x0, y0 = net.nodes[r.nodes[0]]
    pts, t, dist = [[float(x0), float(y0)]], [0.0], 0.0
    max_depth, wet_m, steps = 0.0, 0.0, []
    for n, e in zip(r.nodes, r.edges):
        p = net.pts[e] if net.u[e] == n else net.pts[e][::-1]
        seg = np.hypot(*np.diff(p, axis=0).T)
        total = float(seg.sum()) or 1.0
        for q, s in zip(p[1:], seg):
            pts.append([float(q[0]), float(q[1])])
            t.append(t[-1] + float(cost[e]) * float(s) / total)
        length, d = float(net.length[e]), float(depth[e])
        dist += length
        max_depth = max(max_depth, d)
        wet_m += length if d > VEHICLE.shallow else 0.0
        if steps and steps[-1]["road"] == net.names[e]:
            steps[-1]["m"] += length
            steps[-1]["depth"] = max(steps[-1]["depth"], d)
        else:
            steps.append({"road": net.names[e], "m": length, "depth": d})
    return {
        "pts": [[round(a, 1), round(b, 1)] for a, b in pts],
        "t": [round(v, 1) for v in t],
        "seconds": round(r.cost, 1),
        "metres": round(dist),
        "wet_metres": round(wet_m),
        "max_depth": round(max_depth, 2),
        "edges": r.edges,
        "steps": [{"road": s["road"], "m": round(s["m"]), "depth": round(s["depth"], 2)} for s in steps],
    }
