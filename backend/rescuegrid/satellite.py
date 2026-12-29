"""Satellite layers: Sentinel-1 radar change and Sentinel-2 water index.

The radar pair (16 and 28 August 2024) brackets the real Vadodara flood; the
second pass is at 06:32 IST on 28 August. Radar sees through cloud and smooth
open water is dark, but between buildings water makes the signal *brighter*
(double bounce). So this detector finds open water and cannot find most urban
flooding. The Sentinel-2 image (8 October 2024) is the first nearly cloud-free
one after the event and shows permanent water, not the flood.
"""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import binary_opening, uniform_filter

from .flood import FloodModel

SCENES = {
    "s1_before": "Sentinel-1A RTC, VV, 2024-08-16 01:02 UTC",
    "s1_during": "Sentinel-1A RTC, VV, 2024-08-28 01:02 UTC",
    "s2": "Sentinel-2B L2A, 2024-10-08 05:52 UTC",
}
CREDIT = "Contains modified Copernicus Sentinel data 2024 (Sentinel-1 RTC by Catalyst/Microsoft Planetary Computer)"


def otsu(values: np.ndarray, lo: float, hi: float) -> float:
    """Threshold that best separates two classes in a histogram."""
    hist, edges = np.histogram(values, 256, (lo, hi))
    mid = (edges[:-1] + edges[1:]) / 2
    w = np.cumsum(hist)
    m = np.cumsum(hist * mid)
    with np.errstate(divide="ignore", invalid="ignore"):
        between = (m[-1] * w / w[-1] - m) ** 2 / (w * (w[-1] - w))
    return float(mid[np.nanargmax(between)])


class Satellite:
    def __init__(self, path: Path):
        with np.load(path) as z:
            self.before = _despeckle(z["s1_before"].astype(np.float32))
            self.during = _despeckle(z["s1_during"].astype(np.float32))
            g, r, b, n = (z[f"s2_{k}"].astype(np.float32) for k in ("green", "red", "blue", "nir"))
        self.rgb = np.dstack([r, g, b])
        self.ndwi = (g - n) / np.maximum(g + n, 1)
        self.ndwi_threshold = max(0.0, otsu(self.ndwi, -0.8, 0.8))
        self.water_mask = binary_opening(self.ndwi > self.ndwi_threshold)
        self.change = self.during - self.before

    def open_water(self, level_db: float = -13.0, drop_db: float = -3.0) -> np.ndarray:
        """Cells that are dark during the flood and clearly darker than before."""
        return binary_opening((self.during < level_db) & (self.change < drop_db))

    def compare(self, flood: FloodModel, stage: float) -> dict:
        """Agreement between the simulated extent and radar open water."""
        k = 3  # 10 m radar pixels per 30 m model cell
        sar = self.open_water()
        r, c = flood.fill_stage.shape
        s = sar.reshape(r, k, c, k).mean((1, 3)) >= 0.5
        blind = self.before.reshape(r, k, c, k).mean((1, 3)) > -7.0  # buildings, trees
        m = flood.fill_stage < stage
        inter = int((s & m).sum())
        return {
            "stage_m": round(stage, 2),
            "radar_open_water_km2": round(float(sar.sum()) * 1e-4, 2),
            "model_km2": round(float(m.sum()) * 9e-4, 2),
            "iou": round(inter / max(1, int((s | m).sum())), 3),
            "radar_water_inside_model": round(inter / max(1, int(s.sum())), 3),
            "model_seen_by_radar": round(inter / max(1, int(m.sum())), 3),
            "model_area_radar_blind": round(float((m & blind).sum() / max(1, m.sum())), 3),
        }

    def png(self, layer: str) -> bytes:
        if layer == "rgb":
            lo, hi = np.percentile(self.rgb, [2, 98], axis=(0, 1))
            img = np.clip((self.rgb - lo) / (hi - lo), 0, 1) ** 0.8 * 255
            out = np.dstack([img[..., ::-1], np.full(img.shape[:2], 255)])
        elif layer in ("s1_before", "s1_during"):
            a = self.before if layer == "s1_before" else self.during
            g = np.clip((a + 20) / 25, 0, 1) * 255
            out = np.dstack([g, g, g, np.full(g.shape, 255)])
        elif layer in ("open_water", "ndwi"):
            m = self.open_water() if layer == "open_water" else self.water_mask
            out = np.zeros((*m.shape, 4))
            out[m] = (150, 60, 10, 235) if layer == "open_water" else (170, 130, 0, 235)
        else:
            raise KeyError(layer)
        return cv2.imencode(".png", out.astype(np.uint8))[1].tobytes()


def _despeckle(db: np.ndarray) -> np.ndarray:
    """5x5 mean in linear power, the simplest speckle filter."""
    return 10 * np.log10(np.maximum(uniform_filter(10 ** (db / 10), 5), 1e-5))
