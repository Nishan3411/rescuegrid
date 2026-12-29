"""Static world model: terrain, road network, buildings and places of Vadodara."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path

import cv2
import numpy as np
from scipy.spatial import cKDTree

from .geo import VADODARA, Frame

CELL = 30.0

#: Free-flow speed by OSM road class in km/h. Assumed values for an emergency
#: vehicle on dry urban roads; they are not measured in Vadodara.
ROAD_SPEED_KMH = {
    "motorway": 60, "trunk": 50, "primary": 45, "secondary": 40, "tertiary": 32,
    "unclassified": 25, "residential": 20, "living_street": 12, "service": 12, "road": 20,
    "motorway_link": 40, "trunk_link": 35, "primary_link": 30, "secondary_link": 28,
    "tertiary_link": 25,
}


@dataclass
class RoadNetwork:
    """Undirected road graph. Edge attributes are parallel arrays.

    One-way restrictions are ignored on purpose: rescue teams travel under
    police direction during a declared flood.
    """

    nodes: np.ndarray  # (N, 2) metres
    u: np.ndarray
    v: np.ndarray
    length: np.ndarray
    speed: np.ndarray  # m/s when dry
    bridge: np.ndarray
    names: list[str]
    pts: list[np.ndarray]
    # Raster cells sampled along each edge, flattened, with the owning edge id.
    sample_cell: np.ndarray = field(repr=False, default=None)
    sample_edge: np.ndarray = field(repr=False, default=None)

    @cached_property
    def adjacency(self) -> list[list[tuple[int, int]]]:
        adj: list[list[tuple[int, int]]] = [[] for _ in range(len(self.nodes))]
        for e, (a, b) in enumerate(zip(self.u.tolist(), self.v.tolist())):
            adj[a].append((b, e))
            adj[b].append((a, e))
        return adj

    @cached_property
    def chord(self) -> np.ndarray:
        """Straight-line distance between the end nodes of each edge."""
        return np.hypot(*(self.nodes[self.u] - self.nodes[self.v]).T)

    @cached_property
    def _tree(self) -> cKDTree:
        return cKDTree(self.nodes)

    def nearest_node(self, x: float, y: float) -> tuple[int, float]:
        d, i = self._tree.query((x, y))
        return int(i), float(d)


class World:
    def __init__(self, data_dir: Path, frame: Frame = VADODARA):
        self.frame = frame
        city = json.loads((data_dir / "city.json").read_text())
        with np.load(data_dir / "terrain.npz") as t:
            self.dsm, self.ground = t["dsm"], t["ground"]
        self.rows, self.cols = self.ground.shape
        self.buildings = city["buildings"]
        self.pois = [dict(p, id=f"poi-{i}") for i, p in enumerate(city["pois"])]
        self.rivers, self.ponds, self.parks = city["rivers"], city["ponds"], city["parks"]
        self.attribution = city["attribution"]
        self.osm_timestamp = city["osm_timestamp"]
        self.roads = self._build_roads(city["roads"])

    # -- raster helpers -------------------------------------------------
    def cell(self, x, y):
        """Row/column of a local coordinate. Row 0 is the northern edge."""
        col = np.clip((np.asarray(x) / CELL).astype(int), 0, self.cols - 1)
        row = np.clip(((self.frame.height - np.asarray(y)) / CELL).astype(int), 0, self.rows - 1)
        return row, col

    def cell_centre(self, row, col):
        return (np.asarray(col) + 0.5) * CELL, self.frame.height - (np.asarray(row) + 0.5) * CELL

    def ground_at(self, x, y):
        return self.ground[self.cell(x, y)]

    def _build_roads(self, raw) -> RoadNetwork:
        edges = raw["edges"]
        pts = [np.asarray(e["pts"], float) for e in edges]
        # The DEM under a bridge is the river, not the deck, so only the approaches
        # are sampled; decks are assumed not to be overtopped.
        samples = [p[[0, -1]] if e["bridge"] else _resample(p, CELL / 2) for e, p in zip(edges, pts)]
        xy = np.concatenate(samples)
        r, c = self.cell(xy[:, 0], xy[:, 1])
        size = self.rows * self.cols
        owner = np.repeat(np.arange(len(edges)), [len(s) for s in samples])
        key = np.unique(owner * size + r * self.cols + c)
        return RoadNetwork(
            nodes=np.asarray(raw["nodes"], float),
            u=np.array([e["u"] for e in edges]),
            v=np.array([e["v"] for e in edges]),
            length=np.array([e["len"] for e in edges], float),
            speed=np.array([ROAD_SPEED_KMH.get(e["cls"], 20) / 3.6 for e in edges]),
            bridge=np.array([e["bridge"] for e in edges]),
            names=[e["name"] or e["cls"].replace("_", " ") for e in edges],
            pts=pts,
            sample_cell=key % size,
            sample_edge=key // size,
        )

    # -- surface model used by the camera --------------------------------
    def surface_patch(self, cx: float, cy: float, half: float, res: float = 1.0):
        """Height grid (ground plus flat building roofs) around a point.

        Returns ``(z, roof_mask, x_origin, y_origin)`` with row 0 at the south.
        """
        n = int(2 * half / res)
        xs = cx - half + (np.arange(n) + 0.5) * res
        ys = cy - half + (np.arange(n) + 0.5) * res
        gx = np.clip(xs / CELL - 0.5, 0, self.cols - 1).astype(np.float32)
        gy = np.clip((self.frame.height - ys) / CELL - 0.5, 0, self.rows - 1).astype(np.float32)
        z = cv2.remap(self.ground, *np.meshgrid(gx, gy), cv2.INTER_LINEAR)
        roof = np.zeros_like(z, np.uint8)
        base = z.copy()
        for b in self.buildings:
            p = np.asarray(b["p"], float)
            if np.any(p.max(0) < (cx - half, cy - half)) or np.any(p.min(0) > (cx + half, cy + half)):
                continue
            poly = np.round((p - (cx - half, cy - half)) / res - 0.5).astype(np.int32)
            mask = np.zeros_like(roof)
            cv2.fillPoly(mask, [poly], 1)
            on = mask > 0
            if on.any():
                z[on] = float(np.median(base[on])) + b["h"]
                roof |= mask
        return z, roof.astype(bool), cx - half, cy - half


def _resample(p: np.ndarray, step: float) -> np.ndarray:
    seg = np.hypot(*np.diff(p, axis=0).T)
    s = np.concatenate([[0], np.cumsum(seg)])
    n = max(2, math.ceil(s[-1] / step) + 1)
    t = np.linspace(0, s[-1], n)
    return np.column_stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])])
