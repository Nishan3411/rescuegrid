"""Time routing and allocation and compare each with its baseline.

    python scripts/eval/bench.py
"""

import random
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from rescuegrid.allocation import Need, TeamCap, greedy, optimise  # noqa: E402
from rescuegrid.flood import FloodModel  # noqa: E402
from rescuegrid.routing import BOAT, astar, dijkstra, edge_times  # noqa: E402
from rescuegrid.world import World  # noqa: E402


def routing(pairs: int = 100) -> None:
    t = time.perf_counter()
    world = World(ROOT / "data" / "vadodara")
    flood = FloodModel(world)
    print(f"world and flood model ready in {time.perf_counter() - t:.1f} s: "
          f"{len(world.roads.nodes)} nodes, {len(world.roads.u)} edges")
    for stage in (5, 6, 7):
        print(flood.summary(stage))
    cost = edge_times(world.roads, flood.edge_depths(7.0), BOAT)
    rng, n = random.Random(1), len(world.roads.nodes)
    stats = {dijkstra: [0, 0.0], astar: [0, 0.0]}
    done = equal = 0
    while done < pairs:
        a, b, found = rng.randrange(n), rng.randrange(n), []
        for search, s in stats.items():
            t = time.perf_counter()
            r = search(world.roads, cost, a, b)
            s[1] += time.perf_counter() - t
            if r:
                s[0] += r.expanded
                found.append(r.cost)
        if found:
            done += 1
            equal += abs(found[0] - found[1]) < 1e-6
    for search, (expanded, seconds) in stats.items():
        print(f"{search.__name__}: {expanded} nodes expanded, {seconds / pairs * 1000:.1f} ms per route")
    print(f"equal cost on {equal} of {pairs} pairs")


def allocation(rounds: int = 500) -> None:
    """Random rounds with more people than seats: 5 teams, 14 incidents."""
    rng, gain, seconds = np.random.default_rng(0), [], 0.0
    for _ in range(rounds):
        teams = [TeamCap(f"t{i}", int(rng.choice([6, 8, 14])), int(rng.integers(1, 4))) for i in range(5)]
        needs = [Need(str(i), float(rng.uniform(10, 90)), int(rng.integers(1, 8)), int(rng.random() < 0.25)) for i in range(14)]
        travel = rng.uniform(300, 3600, (5, 14))
        travel[rng.random((5, 14)) < 0.25] = np.inf
        t = time.perf_counter()
        best = optimise(teams, needs, travel)
        seconds += time.perf_counter() - t
        assert best.optimal
        gain.append(best.value / greedy(teams, needs, travel).value - 1)
    g = 100 * np.array(gain)
    print(f"optimiser over greedy, {rounds} random rounds: mean {g.mean():.1f} %, median {np.median(g):.1f} %, "
          f"max {g.max():.1f} %, same value in {100 * (g < 1e-6).mean():.0f} %, {seconds / rounds * 1000:.1f} ms per round")


if __name__ == "__main__":
    routing()
    allocation()
