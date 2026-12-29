import json

import numpy as np
import pytest
from conftest import ROOT
from rasterio.warp import transform
from rescuegrid.flood import Hydrograph, isotonic_decreasing, minimax_fill
from rescuegrid.geo import VADODARA, utm_to_wgs84, wgs84_to_utm
from scipy import ndimage


def test_utm_matches_proj_and_round_trips():
    rng = np.random.default_rng(0)
    lat, lon = rng.uniform(8, 36, 200), rng.uniform(72, 78, 200)
    ex, ny = transform("EPSG:4326", "EPSG:32643", lon.tolist(), lat.tolist())
    for la, lo, e, n in zip(lat, lon, ex, ny):
        ours = wgs84_to_utm(la, lo)
        assert ours == pytest.approx((e, n), abs=1e-3)
        assert utm_to_wgs84(*ours) == pytest.approx((la, lo), abs=1e-8)


def test_frame_covers_vadodara_centre():
    x, y = VADODARA.to_local(22.300, 73.190)
    assert VADODARA.contains(x, y)
    assert VADODARA.to_latlon(x, y) == pytest.approx((22.300, 73.190), abs=1e-8)


@pytest.mark.parametrize("seed", range(5))
def test_minimax_fill_equals_flood_fill_at_every_stage(seed):
    """The one-pass result must reproduce a fresh connected fill at any stage."""
    rng = np.random.default_rng(seed)
    hand = ndimage.gaussian_filter(rng.uniform(0, 30, (40, 50)), 1.5)
    seeds = np.zeros_like(hand, bool)
    seeds[:, 20] = True
    hand[seeds] = 0
    fill = minimax_fill(hand, seeds)
    for stage in np.linspace(0.5, hand.max() + 1, 12):
        low = hand < stage
        labels, _ = ndimage.label(low, structure=np.ones((3, 3)))
        expected = np.isin(labels, np.unique(labels[seeds & low])) & low
        assert np.array_equal(fill < stage, expected)


def test_hollow_behind_a_ridge_stays_dry_until_overtopped():
    hand = np.array([[0.0, 5.0, 1.0]])
    fill = minimax_fill(hand, np.array([[True, False, False]]))
    assert fill.tolist() == [[0.0, 5.0, 5.0]]


def test_isotonic_profile_never_rises_and_keeps_the_mean():
    y = np.array([5.0, 6, 4, 4.5, 3, 3.5, 1])
    z = isotonic_decreasing(y)
    assert (np.diff(z) <= 1e-12).all()
    assert z.mean() == pytest.approx(y.mean())


def test_flood_grows_with_stage_and_depth_is_consistent(flood):
    last = np.zeros(flood.hand.shape, bool)
    for stage in (1, 3, 5, 7, 9):
        d = flood.depth(stage)
        wet = d > 0
        assert (wet | ~last).all()  # never dries while the river rises
        assert d.max() <= stage
        last = wet
    assert flood.depth(5)[flood.river_mask].min() == 5


def test_edge_depth_is_the_deepest_cell_on_the_edge(world, flood):
    stage = 6.0
    ed, d = flood.edge_depths(stage), flood.depth(stage).ravel()
    roads = world.roads
    channel = np.unique(roads.sample_edge[flood.river_mask.ravel()[roads.sample_cell]])
    plain = np.setdiff1d(np.flatnonzero(~roads.bridge), channel)
    for e in np.random.default_rng(1).choice(plain, 200):
        assert ed[e] == pytest.approx(d[roads.sample_cell[roads.sample_edge == e]].max())


def test_hydrograph_peaks_after_the_rain_at_the_chosen_stage():
    rain = json.loads((ROOT / "data/vadodara/meteo.json").read_text())["event_hourly"]["rain_mm"][96:240]
    h = Hydrograph(rain, peak_stage=6.5)
    assert h.stages.max() == pytest.approx(6.5)
    assert np.argmax(h.stages) > np.argmax(np.convolve(rain, np.ones(12), "same"))
    t = float(np.argmax(h.stages)) - 1
    assert h.planning_stage(t, 2) == pytest.approx(6.5)
    assert h.planning_stage(t + 10, 2) == pytest.approx(h.stage(t + 10))
