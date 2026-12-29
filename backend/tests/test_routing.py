import math
from itertools import pairwise

import numpy as np
import pytest
from rescuegrid.planner import PlanError, Planner, position_at
from rescuegrid.routing import BOAT, VEHICLE, astar, dijkstra, distances_from, edge_times, trace
from rescuegrid.world import RoadNetwork


def random_network(seed: int, n: int = 120) -> tuple[RoadNetwork, np.ndarray]:
    rng = np.random.default_rng(seed)
    nodes = rng.uniform(0, 1000, (n, 2))
    u, v = [], []
    for i in range(n):
        for j in np.argsort(np.hypot(*(nodes - nodes[i]).T))[1:4]:
            u.append(i)
            v.append(int(j))
    u, v = np.array(u), np.array(v)
    chord = np.hypot(*(nodes[u] - nodes[v]).T)
    net = RoadNetwork(nodes, u, v, chord * rng.uniform(1, 1.6, len(u)), rng.uniform(3, 14, len(u)), np.zeros(len(u), bool),
                      ["road"] * len(u), [nodes[[a, b]] for a, b in zip(u, v)])
    return net, rng.choice([0, 0, 0, 0.3, 2.0], len(u))


def bellman_ford(net, cost, src):
    d = np.full(len(net.nodes), math.inf)
    d[src] = 0
    for _ in range(len(net.nodes)):
        nd = d.copy()
        np.minimum.at(nd, net.v, d[net.u] + cost)
        np.minimum.at(nd, net.u, d[net.v] + cost)
        if np.array_equal(nd, d):
            break
        d = nd
    return d


@pytest.mark.parametrize("mode", [VEHICLE, BOAT], ids=lambda m: m.name)
@pytest.mark.parametrize("seed", range(6))
def test_astar_dijkstra_and_bellman_ford_agree_on_random_graphs(seed, mode):
    net, depth = random_network(seed)
    cost = edge_times(net, depth, mode)
    truth = bellman_ford(net, cost, 0)
    assert np.allclose(distances_from(net, cost, 0), truth)
    for dst in range(1, len(net.nodes), 7):
        a, d = astar(net, cost, 0, dst), dijkstra(net, cost, 0, dst)
        if math.isinf(truth[dst]):
            assert a is None and d is None
        else:
            assert a.cost == pytest.approx(truth[dst], rel=1e-9)
            assert d.cost == pytest.approx(truth[dst], rel=1e-9)
            assert sum(cost[e] for e in a.edges) == pytest.approx(a.cost)


@pytest.mark.parametrize("stage", [0.0, 5.0, 7.0])
@pytest.mark.parametrize("mode", [VEHICLE, BOAT], ids=lambda m: m.name)
def test_astar_equals_dijkstra_on_the_flooded_city(world, flood, stage, mode):
    net = world.roads
    cost = edge_times(net, flood.edge_depths(stage), mode)
    rng = np.random.default_rng(int(stage))
    ea = ed = found = 0
    for s, t in rng.integers(0, len(net.nodes), (25, 2)):
        a, d = astar(net, cost, int(s), int(t)), dijkstra(net, cost, int(s), int(t))
        assert (a is None) == (d is None)
        if a:
            found += 1
            assert a.cost == pytest.approx(d.cost, rel=1e-9)
            ea, ed = ea + a.expanded, ed + d.expanded
    assert found
    assert ea <= ed  # the heuristic must not cost extra work


def test_vehicles_never_use_deep_edges_and_boats_can(world, flood):
    net, depth = world.roads, flood.edge_depths(6.0)
    v, b = edge_times(net, depth, VEHICLE), edge_times(net, depth, BOAT)
    assert np.isinf(v[depth > 0.5]).all() and np.isfinite(v[depth <= 0.5]).all()
    assert np.isfinite(b).all()
    dry = depth <= 0.1
    assert np.allclose(b[dry], v[dry] / 0.8)


def test_bridge_deck_ignores_the_river_below(world, flood):
    ed = flood.edge_depths(1.0)
    crossing = [e for e in np.flatnonzero(world.roads.bridge)
                if flood.river_mask[world.cell(world.roads.pts[e][:, 0], world.roads.pts[e][:, 1])].any()]
    assert crossing and np.median(ed[crossing]) == 0


def test_trace_is_a_connected_timed_polyline(world, flood):
    net, depth = world.roads, flood.edge_depths(5.0)
    cost = edge_times(net, depth, BOAT)
    r = astar(net, cost, 10, 9000)
    t = trace(net, cost, depth, r)
    assert t["t"][0] == 0 and t["t"][-1] == pytest.approx(r.cost, abs=0.2)
    assert all(b >= a for a, b in pairwise(t["t"]))
    walked = sum(math.dist(a, b) for a, b in pairwise(t["pts"]))
    assert walked == pytest.approx(t["metres"], rel=0.01)


def test_planner_reports_unreachable_points(world, flood):
    p = Planner(world, flood)
    wet = np.argwhere((flood.depth(6.0) > 3) & ~flood.river_mask)
    for r, c in wet[::200]:
        xy = tuple(map(float, world.cell_centre(r, c)))
        if math.isinf(p.travel("vehicle", 6.0, (4242.8, 2949.4), xy)):
            with pytest.raises(PlanError):
                p.route("vehicle", 6.0, (4242.8, 2949.4), xy)
            return
    pytest.fail("expected at least one unreachable flooded point")


def test_position_playback_interpolates():
    plan = {"pts": [[0, 0], [10, 0], [10, 0], [10, 20]], "t": [0, 10, 20, 30]}
    assert position_at(plan, 5) == (5, 0)
    assert position_at(plan, 15) == (10, 0)
    assert position_at(plan, 25) == (10, 10)
    assert position_at(plan, 99) == (10, 20)
