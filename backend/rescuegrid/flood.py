"""Flood inundation: connected fill relative to the river.

A single horizontal water plane is wrong for a river that falls several metres
across the map. Instead each cell stores its height above the nearest river
point (HAND). A cell is wet at river stage ``s`` when a path of cells from the
channel exists on which every HAND value is below ``s``.

The smallest such stage per cell is a minimax path problem. One priority-flood
pass from the river computes it for every cell, after which the extent at *any*
stage is a comparison, not another flood fill::

    wet(s)   = fill_stage < s
    depth(s) = s - hand   where wet

This has no momentum, no rainfall ponding, no drains and no travel time. It
answers "what could be under water if the river stood s metres higher".
"""

from __future__ import annotations

import heapq

import numpy as np
from scipy.ndimage import gaussian_filter1d, percentile_filter
from scipy.spatial import cKDTree

from .world import CELL, World, _resample


def isotonic_decreasing(y: np.ndarray) -> np.ndarray:
    """Pool-adjacent-violators fit of a non-increasing sequence."""
    blocks: list[list[float]] = []
    for v in y:
        blocks.append([float(v), 1])
        while len(blocks) > 1 and blocks[-2][0] < blocks[-1][0]:
            v2, n2 = blocks.pop()
            v1, n1 = blocks.pop()
            blocks.append([(v1 * n1 + v2 * n2) / (n1 + n2), n1 + n2])
    return np.concatenate([np.full(int(n), v) for v, n in blocks])


def minimax_fill(hand: np.ndarray, seeds: np.ndarray) -> np.ndarray:
    """Lowest stage at which each cell connects to a seed (8-neighbour)."""
    rows, cols = hand.shape
    h = hand.ravel().tolist()
    out = [float("inf")] * (rows * cols)
    heap = []
    for i in np.flatnonzero(seeds.ravel()).tolist():
        out[i] = h[i]
        heap.append((h[i], i))
    heapq.heapify(heap)
    while heap:
        s, i = heapq.heappop(heap)
        if s > out[i]:
            continue
        r, c = divmod(i, cols)
        for rr in range(max(0, r - 1), min(rows, r + 2)):
            for cc in range(max(0, c - 1), min(cols, c + 2)):
                j = rr * cols + cc
                t = h[j] if h[j] > s else s
                if t < out[j]:
                    out[j] = t
                    heapq.heappush(heap, (t, j))
    return np.array(out).reshape(rows, cols)


class FloodModel:
    def __init__(self, world: World):
        self.world = world
        samples, elev, seeds = [], [], np.zeros(world.ground.shape, bool)
        for river in world.rivers:
            p = _resample(np.asarray(river["pts"], float), CELL / 2)
            keep = (p[:, 0] >= 0) & (p[:, 0] < world.frame.width) & (p[:, 1] >= 0) & (p[:, 1] < world.frame.height)
            p = p[keep]
            if len(p) < 5:
                continue
            r, c = world.cell(p[:, 0], p[:, 1])
            seeds[r, c] = True
            # Lowest surface within one cell: the 30 m DEM blurs a narrow channel.
            low = np.min([
                world.dsm[np.clip(r + dr, 0, world.rows - 1), np.clip(c + dc, 0, world.cols - 1)]
                for dr in (-1, 0, 1) for dc in (-1, 0, 1)
            ], axis=0)
            samples.append(p)
            # OSM rivers are drawn downstream, so the profile must not rise.
            elev.append(gaussian_filter1d(isotonic_decreasing(low), 6))
        self.river_mask = seeds
        tree = cKDTree(np.vstack(samples))
        rr, cc = np.indices(world.ground.shape)
        x, y = world.cell_centre(rr, cc)
        _, idx = tree.query(np.column_stack([x.ravel(), y.ravel()]))
        self.river_z = np.concatenate(elev)[idx].reshape(world.ground.shape)
        self.hand = np.maximum(world.ground - self.river_z, 0.0)
        # Roads cross the channel on bridges or embankments. Where a road sample
        # falls on a channel cell, use the height of the surrounding banks (75th
        # percentile within 75 m) instead of the river bed.
        bank = percentile_filter(self.hand, 75, size=5).ravel()
        self.hand[seeds] = 0.0  # burn the channel in
        self.fill_stage = minimax_fill(self.hand, seeds)
        cell = world.roads.sample_cell
        raised = seeds.ravel()[cell] | world.roads.bridge[world.roads.sample_edge]
        self.road_hand = np.where(raised, bank[cell], self.hand.ravel()[cell])
        self.road_fill = np.where(raised, bank[cell], self.fill_stage.ravel()[cell])

    def depth(self, stage: float) -> np.ndarray:
        return np.where(self.fill_stage < stage, stage - self.hand, 0.0)

    def depth_at(self, x: float, y: float, stage: float) -> float:
        rc = self.world.cell(x, y)
        return float(max(0.0, stage - self.hand[rc])) if self.fill_stage[rc] < stage else 0.0

    def water_z_at(self, x: float, y: float, stage: float) -> float:
        return float(self.river_z[self.world.cell(x, y)] + stage)

    def edge_depths(self, stage: float) -> np.ndarray:
        """Deepest water met along every road edge."""
        roads = self.world.roads
        d = np.where(self.road_fill < stage, stage - self.road_hand, 0.0)
        out = np.zeros(len(roads.u))
        np.maximum.at(out, roads.sample_edge, d)
        return out

    def summary(self, stage: float) -> dict:
        d = self.depth(stage)
        wet = d > 0
        roads = self.world.roads
        ed = self.edge_depths(stage)
        return {
            "stage_m": round(stage, 2),
            "flooded_km2": round(float(wet.sum()) * CELL**2 / 1e6, 2),
            "flooded_fraction": round(float(wet.mean()), 3),
            "mean_depth_m": round(float(d[wet].mean()), 2) if wet.any() else 0.0,
            "max_depth_m": round(float(d.max()), 2),
            "roads_impassable_km": round(float(roads.length[ed > 0.5].sum()) / 1000, 1),
            "roads_total_km": round(float(roads.length.sum()) / 1000, 1),
        }


class Hydrograph:
    """River stage over the event, shaped by observed-reanalysis rainfall.

    Hourly ERA5 rain for 24-31 August 2024 is routed through two linear
    reservoirs in series, then rescaled so the crest equals ``peak_stage``.
    The *timing and shape* come from real rainfall; the crest height is a
    scenario setting, not a measurement of the 2024 flood.
    """

    HOURS = 144

    def __init__(self, hourly_rain: list[float], peak_stage: float = 7.0, base_stage: float = 1.0,
                 k_hours: float = 9.0):
        self.rain = np.asarray(hourly_rain, float)
        q1 = q2 = 0.0
        flow = np.zeros(len(self.rain))
        for i, r in enumerate(self.rain):
            q1 += (r - q1) / k_hours
            q2 += (q1 - q2) / k_hours
            flow[i] = q2
        self.shape = flow / flow.max()
        self.base, self.peak = base_stage, peak_stage

    @property
    def stages(self) -> np.ndarray:
        # Stage grows more slowly than discharge (Manning, wide channel: h ~ Q^0.6).
        return self.base + (self.peak - self.base) * self.shape**0.6

    def stage(self, hour: float) -> float:
        s = self.stages
        return float(np.interp(hour, np.arange(len(s)), s))

    def planning_stage(self, hour: float, lookahead: float = 2.0) -> float:
        """Highest stage expected during the lookahead window."""
        s = self.stages
        t = np.append(np.arange(np.ceil(hour), min(hour + lookahead, len(s) - 1) + 1e-9), [hour, hour + lookahead])
        return float(np.interp(t, np.arange(len(s)), s).max())
