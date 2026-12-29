"""Builds rescue plans: travel times, assignment, stop order, routes, timeline."""

from __future__ import annotations

import math
import re
from functools import lru_cache

import numpy as np

from . import allocation as alloc
from .flood import FloodModel
from .routing import MODES, OFFROAD_SPEED, astar, dijkstra, distances_from, edge_times, trace
from .world import World

MAX_SNAP_M = 250.0

# OSM tags an eye clinic and a general hospital alike, so the name is all there is to go on.
SPECIALIST = re.compile(
    r"\b(eye|netra\w*|retina|sight|vision|laser|lasik|oral|dental|ent|e\.n\.t|skin|cosmetic|plastic|aesthetique|mental|psychiatric"
    r"|kidney|kidacare|cancer|diabetes|digestive|gastro|chest|pain|women\W?s|child|children|maternity|homeopathic|ayurvedic|nisargopchar)\b",
    re.I)


class PlanError(ValueError):
    pass


class Planner:
    def __init__(self, world: World, flood: FloodModel):
        self.world, self.flood, self.net = world, flood, world.roads
        self.costs = lru_cache(maxsize=32)(self._costs)
        self.from_node = lru_cache(maxsize=512)(self._from_node)

    # Stages are rounded to 5 cm so repeated planning reuses the same searches.
    def _costs(self, mode: str, stage: float) -> tuple[np.ndarray, np.ndarray]:
        depth = self.flood.edge_depths(stage)
        return edge_times(self.net, depth, MODES[mode]), depth

    def _from_node(self, mode: str, stage: float, node: int) -> np.ndarray:
        return distances_from(self.net, self.costs(mode, stage)[0], node)

    def travel(self, mode: str, stage: float, a: tuple[float, float], b: tuple[float, float]) -> float:
        """Seconds from a to b, including walking or wading between road and point."""
        na, da = self.net.nearest_node(*a)
        nb, db = self.net.nearest_node(*b)
        if max(da, db) > MAX_SNAP_M:
            return math.inf
        return float(self.from_node(mode, stage, na)[nb]) + (da + db) / OFFROAD_SPEED

    def route(self, mode: str, stage: float, a, b, algorithm: str = "astar") -> dict:
        if mode not in MODES:
            raise PlanError("mode must be vehicle or boat")
        stage = round(stage * 20) / 20
        cost, depth = self.costs(mode, stage)
        na, da = self.net.nearest_node(*a)
        nb, db = self.net.nearest_node(*b)
        if max(da, db) > MAX_SNAP_M:
            raise PlanError(f"a point is more than {MAX_SNAP_M:.0f} m from any mapped road")
        r = {"astar": astar, "dijkstra": dijkstra}[algorithm](self.net, cost, na, nb)
        if r is None:
            raise PlanError(f"no {mode} route at a river stage of {stage:.2f} m")
        out = trace(self.net, cost, depth, r)
        out["expanded"] = r.expanded
        # Leave from and arrive at the real points, not the road nodes.
        t0, t1 = da / OFFROAD_SPEED, db / OFFROAD_SPEED
        out["pts"] = [[round(a[0], 1), round(a[1], 1)], *out["pts"], [round(b[0], 1), round(b[1], 1)]]
        out["t"] = [0.0, *[round(t + t0, 1) for t in out["t"]], round(r.cost + t0 + t1, 1)]
        out["seconds"] = out["t"][-1]
        out["offroad_m"] = round(da + db)
        return out

    def dry_hospitals(self, stage: float) -> list[dict]:
        """Hospitals above the water, leaving out clinics whose name says they treat one speciality."""
        return [p for p in self.world.pois if p["kind"] == "hospital" and not SPECIALIST.search(p["name"])
                and self.flood.depth_at(p["x"], p["y"], stage) <= 0.1]

    def assign(self, teams: list[dict], incidents: list[dict], stage: float, max_stops: int = 4) -> dict:
        """Solve the assignment with both methods and order the stops."""
        stage = round(stage * 20) / 20
        caps = [alloc.TeamCap(t["id"], t["seats"], t["kits"], max_stops) for t in teams]
        needs = [alloc.Need(str(i["id"]), i["priority"]["score"], i["people"], int(i["vulnerability"] == "medical"))
                 for i in incidents]
        travel = np.array([[self.travel(t["mode"], stage, (t["x"], t["y"]), (i["x"], i["y"])) for i in incidents]
                           for t in teams]).reshape(len(teams), len(incidents))
        best, base = alloc.optimise(caps, needs, travel), alloc.greedy(caps, needs, travel)
        return {
            "stage": stage,
            "optimised": self._evaluate(best, teams, incidents, travel, stage),
            "greedy": self._evaluate(base, teams, incidents, travel, stage),
        }

    def _evaluate(self, a: alloc.Assignment, teams, incidents, travel, stage) -> dict:
        idx = {str(i["id"]): k for k, i in enumerate(incidents)}
        out, people, weighted, latest = [], 0, 0.0, 0.0
        for k, t in enumerate(teams):
            sel = [idx[s] for s in a.stops[t["id"]]]
            if not sel:
                continue
            pts = [(incidents[i]["x"], incidents[i]["y"]) for i in sel]
            between = np.array([[self.travel(t["mode"], stage, p, q) if p != q else 0.0 for q in pts] for p in pts])
            order, cost = alloc.order_stops(np.array([travel[k, i] for i in sel]), between,
                                            [incidents[i]["priority"]["score"] for i in sel])
            stops = [incidents[sel[o]]["id"] for o in order]
            arrive = travel[k, sel[order[0]]]
            for p, q in zip(order, order[1:]):
                arrive += alloc.SERVICE_S + between[p, q]
            latest = max(latest, float(arrive))
            weighted += cost
            people += sum(incidents[i]["people"] for i in sel)
            out.append({"team": t["id"], "incidents": stops, "last_arrival_s": round(float(arrive))})
        return {
            "method": a.method, "proven_optimal": a.optimal, "value": round(a.value, 2), "teams": out,
            "people": people, "incidents": sum(len(o["incidents"]) for o in out),
            "last_arrival_min": round(latest / 60, 1), "unassigned": a.unassigned,
        }

    def rescue_plan(self, team: dict, stops: list[dict], stage: float, hour: float) -> dict:
        """Full timeline for one team: base, stops in order, then a dry hospital."""
        stage = round(stage * 20) / 20
        mode, here = team["mode"], (team["x"], team["y"])
        pts, t, legs, plan_stops = [[round(here[0], 1), round(here[1], 1)]], [0.0], [], []

        def leg(to, label):
            r = self.route(mode, stage, tuple(pts[-1]), to)
            legs.append({"to": label, "start": t[-1], "metres": r["metres"], "wet_metres": r["wet_metres"],
                         "max_depth": r["max_depth"], "seconds": r["seconds"], "steps": r["steps"], "edges": r["edges"]})
            base = t[-1]
            pts.extend(r["pts"][1:])
            t.extend(round(base + v, 1) for v in r["t"][1:])

        for s in stops:
            leg((s["x"], s["y"]), f"incident {s['id']}")
            arrive = t[-1]
            pts.append(pts[-1])
            t.append(round(arrive + alloc.SERVICE_S, 1))
            plan_stops.append({"incident": s["id"], "x": s["x"], "y": s["y"], "people": s["people"],
                               "arrive": arrive, "depart": t[-1]})
        reach = [(self.travel(mode, stage, tuple(pts[-1]), (h["x"], h["y"])), h["id"], h) for h in self.dry_hospitals(stage)]
        reach = [r for r in reach if math.isfinite(r[0])]
        if not reach:
            raise PlanError(f"{team['name']}: no dry hospital can be reached after the last stop")
        _, _, drop = min(reach, key=lambda r: r[:2])
        leg((drop["x"], drop["y"]), drop["name"])
        return {
            "kind": "rescue", "team": team["id"], "mode": mode, "hour": round(hour, 2), "stage": stage,
            "stops": plan_stops, "dropoff": {"name": drop["name"], "x": drop["x"], "y": drop["y"]},
            "legs": legs, "pts": pts, "t": t, "total_s": t[-1],
            "metres": sum(x["metres"] for x in legs), "wet_metres": sum(x["wet_metres"] for x in legs),
            "max_depth": max(x["max_depth"] for x in legs), "people": sum(s["people"] for s in stops),
        }

    def blocked_ahead(self, plan: dict, elapsed: float, stage: float) -> str | None:
        """Name of the first remaining road the team can no longer use."""
        cost, depth = self.costs(plan["mode"], round(stage * 20) / 20)
        for lg in plan["legs"]:
            if lg["start"] + lg["seconds"] < elapsed:
                continue
            t = lg["start"]
            planned, _ = self.costs(plan["mode"], plan["stage"])
            for e in lg["edges"]:
                t += float(planned[e])
                if t >= elapsed and not math.isfinite(cost[e]):
                    return f"{self.net.names[e]} is under {depth[e]:.1f} m of water"
        return None


def position_at(plan: dict, elapsed: float) -> tuple[float, float]:
    t = plan["t"]
    return (float(np.interp(elapsed, t, [p[0] for p in plan["pts"]])),
            float(np.interp(elapsed, t, [p[1] for p in plan["pts"]])))
