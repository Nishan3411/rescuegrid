from itertools import product

import numpy as np
import pytest
from rescuegrid.allocation import SERVICE_S, Need, TeamCap, greedy, optimise, order_stops, value_matrix
from rescuegrid.priority import DEFAULT_WEIGHTS, Situation, score, validate_weights


def instance(seed, nt=3, ni=6):
    rng = np.random.default_rng(seed)
    teams = [TeamCap(f"t{k}", int(rng.integers(4, 12)), int(rng.integers(0, 3)), 3) for k in range(nt)]
    needs = [Need(str(i), float(rng.uniform(5, 95)), int(rng.integers(1, 7)), int(rng.random() < 0.3)) for i in range(ni)]
    travel = rng.uniform(120, 5400, (nt, ni))
    travel[rng.random((nt, ni)) < 0.2] = np.inf
    return teams, needs, travel


def check(a, teams, needs, travel):
    by = {n.id: (i, n) for i, n in enumerate(needs)}
    served = [i for s in a.stops.values() for i in s]
    assert len(served) == len(set(served))
    assert set(served) | set(a.unassigned) == set(by) and not set(served) & set(a.unassigned)
    for k, t in enumerate(teams):
        mine = [by[i] for i in a.stops[t.id]]
        assert sum(n.people for _, n in mine) <= t.seats
        assert sum(n.kits for _, n in mine) <= t.kits
        assert len(mine) <= t.max_stops
        assert all(np.isfinite(travel[k, i]) for i, _ in mine)


def brute_force(teams, needs, travel):
    v, best = value_matrix(teams, needs, travel), 0.0
    for pick in product(range(-1, len(teams)), repeat=len(needs)):
        ok, total = True, 0.0
        for k, t in enumerate(teams):
            mine = [i for i, p in enumerate(pick) if p == k]
            ok &= (sum(needs[i].people for i in mine) <= t.seats and sum(needs[i].kits for i in mine) <= t.kits
                   and len(mine) <= t.max_stops and all(np.isfinite(travel[k, i]) for i in mine))
            total += sum(v[k, i] for i in mine)
        if ok:
            best = max(best, total)
    return best


@pytest.mark.parametrize("seed", range(12))
def test_milp_is_optimal_and_never_worse_than_greedy(seed):
    teams, needs, travel = instance(seed)
    opt, base = optimise(teams, needs, travel), greedy(teams, needs, travel)
    check(opt, teams, needs, travel)
    check(base, teams, needs, travel)
    assert opt.optimal
    assert opt.value >= base.value - 1e-9
    assert opt.value == pytest.approx(brute_force(teams, needs, travel), rel=1e-6)


def test_optimiser_beats_greedy_when_greedy_wastes_the_only_boat():
    teams = [TeamCap("boat", 6, 0), TeamCap("truck", 6, 0)]
    needs = [Need("a", 60, 6), Need("b", 59, 6)]
    travel = np.array([[300.0, 400.0], [320.0, np.inf]])  # only the boat reaches b
    assert greedy(teams, needs, travel).unassigned == {"b": "no capacity left in this round"}
    assert optimise(teams, needs, travel).unassigned == {}


def test_unassigned_reasons():
    teams = [TeamCap("t", 4, 0)]
    needs = [Need("far", 50, 1), Need("big", 50, 9), Need("ok", 10, 2)]
    a = optimise(teams, needs, np.array([[np.inf, 60.0, 60.0]]))
    assert "reach" in a.unassigned["far"] and "larger" in a.unassigned["big"]
    assert a.stops == {"t": ["ok"]}


def test_stop_order_minimises_weighted_arrival():
    between = np.array([[0, 100.0], [100.0, 0]])
    order, cost = order_stops(np.array([100.0, 150.0]), between, [1, 100])
    assert order == [1, 0]
    assert cost == pytest.approx(100 * 150 + 1 * (150 + SERVICE_S + 100))


BASE = Situation("on_roof", 0.5, 0.5, "none", 2, True, 1)


def test_priority_contributions_add_up_and_respond_to_each_factor():
    s = score(BASE)
    assert sum(s["contributions"].values()) == pytest.approx(s["score"], abs=0.3)
    worse = [
        Situation("in_water", 0.5, 0.5, "none", 2, True, 1), Situation("on_roof", 1.5, 1.5, "none", 2, True, 1),
        Situation("on_roof", 0.5, 1.2, "none", 2, True, 1), Situation("on_roof", 0.5, 0.5, "medical", 2, True, 1),
        Situation("on_roof", 0.5, 0.5, "none", 9, True, 1), Situation("on_roof", 0.5, 0.5, "none", 2, False, 1),
        Situation("on_roof", 0.5, 0.5, "none", 2, True, 5),
    ]
    assert all(score(w)["score"] > s["score"] for w in worse)
    assert score(Situation("in_water", 9, 19, "medical", 200, False, 99))["score"] == pytest.approx(100, abs=0.1)


def test_weights_are_validated_and_applied():
    only_depth = {k: float(k == "depth") for k in DEFAULT_WEIGHTS}
    assert score(BASE, only_depth)["score"] == 25.0
    for bad in ({}, {**DEFAULT_WEIGHTS, "x": 1}, {**DEFAULT_WEIGHTS, "depth": -1}, {**DEFAULT_WEIGHTS, "depth": float("nan")},
                dict.fromkeys(DEFAULT_WEIGHTS, 0)):
        with pytest.raises(ValueError):
            validate_weights(bad)
