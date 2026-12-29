import json
from datetime import timedelta

import numpy as np
import pytest
from conftest import ROOT
from rescuegrid.drones import LAYER_M, SurveyRequest, lanes, simulate
from rescuegrid.forecast import LAGS, Series, run_experiment
from rescuegrid.satellite import Satellite, otsu

AREA = {"x": 5300, "y": 4600, "width": 700, "height": 700, "base": (4242, 2949)}


@pytest.mark.parametrize("seed", range(5))
@pytest.mark.parametrize("n", [1, 3, 6])
def test_fleet_covers_the_area_safely(seed, n):
    r = simulate(SurveyRequest(**AREA, drones=n, seed=seed))
    assert r["finished"] and r["coverage"] >= 0.99
    assert r["conflicts"] == 0
    assert all(d["min_battery"] >= 5 for d in r["drones"])
    for d in r["drones"]:
        x, y, z, _, state = d["track"][-1]
        assert (x, y, z) == (*AREA["base"], 0.0) and state == "idle"
    if n > 1:
        assert r["min_separation"] >= LAYER_M - 0.1


def test_same_seed_same_flight_and_other_seed_differs():
    a, b, c = (simulate(SurveyRequest(**AREA, seed=s)) for s in (4, 4, 5))
    assert json.dumps(a) == json.dumps(b)
    assert json.dumps(a) != json.dumps(c)


def test_large_area_forces_battery_swaps_and_still_finishes():
    r = simulate(SurveyRequest(1000, 1000, 2400, 2400, (900, 900), drones=2, seed=2))
    assert r["finished"] and r["coverage"] >= 0.98
    assert all(d["sorties"] > 1 for d in r["drones"])
    assert any("battery" in e["event"] for e in r["events"])
    assert all(d["min_battery"] >= 5 for d in r["drones"])


def test_one_drone_at_a_time_in_the_vertical_corridor():
    r = simulate(SurveyRequest(**AREA, drones=5, seed=3))
    tracks = [d["track"] for d in r["drones"]]
    for step in zip(*tracks):
        assert sum(s[4] in ("climb", "descend") for s in step) <= 1


def test_separation_holds_wherever_the_base_is():
    """A drone once descended through another that waited above the base."""
    rng = np.random.default_rng(0)
    for seed in range(60):
        w, h = rng.uniform(200, 900, 2)
        base = (2000 + rng.uniform(-600, w + 600), 2000 + rng.uniform(-600, h + 600))
        r = simulate(SurveyRequest(2000, 2000, w, h, base, drones=int(rng.integers(2, 7)), seed=seed, wind=rng.uniform(0, 7)))
        assert r["finished"] and r["conflicts"] == 0
        assert r["min_separation"] is None or r["min_separation"] >= LAYER_M - 0.1


def test_lane_spacing_respects_overlap():
    req = SurveyRequest(0, 0, 1000, 600, (0, 0), altitude=50, overlap=0.3)
    strips, swath = lanes(req, 70)
    ys = [a[1] for a, _ in strips]
    assert ys[0] - swath / 2 <= 1e-6 and ys[-1] + swath / 2 >= 600 - 1e-6
    assert max(np.diff(ys)) <= swath * 0.7 + 1e-6


@pytest.mark.parametrize("bad", [{"drones": 0}, {"altitude": 10}, {"width": 10}, {"wind": 30}])
def test_survey_limits(bad):
    with pytest.raises(ValueError):
        simulate(SurveyRequest(**{**AREA, **bad}))


@pytest.fixture(scope="module")
def series():
    return Series(json.loads((ROOT / "data/vadodara/meteo.json").read_text())["daily"])


def test_features_do_not_see_the_future(series):
    """Changing anything after day i must not change the features of day i."""
    i = np.array([5000])
    before = series.features(i, 1, False)
    rain, flow = series.rain.copy(), series.flow.copy()
    try:
        series.rain[5001:] = 999
        series.flow[5001:] = 999
        assert np.array_equal(before, series.features(i, 1, False), equal_nan=True)
        assert not np.array_equal(before.shape, series.features(i, 1, True).shape)
    finally:
        series.rain, series.flow = rain, flow


def test_forecast_experiment_is_split_by_time_and_reports_skill(series):
    r = run_experiment(series)
    for h in r["horizons"]:
        assert min(h["test_years"]) == 2019
        m = h["models"]
        assert m["ridge"]["mae"] < m["persistence"]["mae"]
        lo, hi = m["ridge"]["skill_ci95"]
        assert lo <= m["ridge"]["mae_skill_vs_persistence"] <= hi
    assert series.usable(1)[0] >= LAGS
    assert series.days[1] - series.days[0] == timedelta(1)


def test_otsu_separates_two_clear_classes():
    v = np.concatenate([np.random.default_rng(0).normal(-0.5, 0.05, 900), np.random.default_rng(1).normal(0.4, 0.05, 100)])
    assert -0.35 < otsu(v, -1, 1) < 0.25


def test_satellite_layers(flood):
    s = Satellite(ROOT / "data/vadodara/satellite.npz")
    # Sursagar lake, a permanent water body in the old city.
    r, c = int((6600 - 3010) / 10), int(4470 / 10)
    assert s.water_mask[r - 6:r + 6, c - 6:c + 6].any()
    for layer in ("rgb", "s1_before", "s1_during", "open_water", "ndwi"):
        assert s.png(layer).startswith(b"\x89PNG")
    with pytest.raises(KeyError):
        s.png("../etc")
    cmp = s.compare(flood, 6.0)
    # Radar open water should fall inside the modelled flood far more often than chance.
    assert cmp["radar_water_inside_model"] > 2 * cmp["model_km2"] / 39.6
