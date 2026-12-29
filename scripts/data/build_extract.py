"""Turn the raw downloads into the compact extract the application loads.

    python scripts/data/build_extract.py <osm.json> <raster_dir> <meteo_dir>

Writes data/vadodara/{city.json,terrain.npz,satellite.npz,meteo.json}.
Everything is in the local metric frame defined in rescuegrid.geo.
"""

import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from rescuegrid.geo import VADODARA as F  # noqa: E402

OUT = ROOT / "data" / "vadodara"
CELL = 30.0
KEEP_ROADS = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
    "living_street", "service", "motorway_link", "trunk_link", "primary_link",
    "secondary_link", "tertiary_link", "road",
}


def local(geom):
    return [F.to_local(p["lat"], p["lon"]) for p in geom]


def r1(pts):
    return [[round(x, 1), round(y, 1)] for x, y in pts]


def inside(p, margin=0.0):
    return -margin <= p[0] < F.width + margin and -margin <= p[1] < F.height + margin


def build_roads(elements):
    ways = [e for e in elements if e["type"] == "way" and e.get("tags", {}).get("highway") in KEEP_ROADS]
    coords, uses = {}, Counter()
    for w in ways:
        for n, p in zip(w["nodes"], local(w["geometry"])):
            coords[n] = p
        for n in w["nodes"]:
            uses[n] += 1
        uses[w["nodes"][0]] += 1
        uses[w["nodes"][-1]] += 1

    raw = []
    for w in ways:
        t = w["tags"]
        part = []
        for n in w["nodes"]:
            if not inside(coords[n]):
                part = []
                continue
            part.append(n)
            if len(part) > 1 and uses[n] > 1:
                raw.append((part, t["highway"], t.get("bridge", "no") != "no", t.get("name", "")))
                part = [n]

    adj = defaultdict(list)
    for i, (p, *_) in enumerate(raw):
        adj[p[0]].append((p[-1], i))
        adj[p[-1]].append((p[0], i))
    seen, best = set(), set()
    for s in adj:
        if s in seen:
            continue
        comp, stack = {s}, [s]
        while stack:
            for v, _ in adj[stack.pop()]:
                if v not in comp:
                    comp.add(v)
                    stack.append(v)
        seen |= comp
        if len(comp) > len(best):
            best = comp
    kept = [e for e in raw if e[0][0] in best and e[0][0] != e[0][-1]]
    index = {n: i for i, n in enumerate(sorted({n for p, *_ in kept for n in (p[0], p[-1])}))}
    nodes = [None] * len(index)
    for n, i in index.items():
        nodes[i] = [round(coords[n][0], 1), round(coords[n][1], 1)]
    edges = []
    for p, cls, bridge, name in kept:
        pts = [coords[n] for n in p]
        length = sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
        edges.append({
            "u": index[p[0]], "v": index[p[-1]], "len": round(max(length, 0.1), 1), "cls": cls,
            "bridge": bridge, "name": name, "pts": r1(pts),
        })
    print(f"roads: {len(ways)} ways -> {len(nodes)} nodes, {len(edges)} edges "
          f"(largest component; {len(raw) - len(kept)} edges dropped)")
    return {"nodes": nodes, "edges": edges}


def build_buildings(elements):
    out = []
    for e in elements:
        t = e.get("tags", {})
        if e["type"] != "way" or "building" not in t or len(e.get("geometry", [])) < 4:
            continue
        pts = np.array(local(e["geometry"])[:-1], np.float32)
        if not inside(pts.mean(0)):
            continue
        area = float(cv2.contourArea(pts))
        if area < 12:
            continue
        simple = cv2.approxPolyDP(pts, 0.6, True)[:, 0]
        if len(simple) < 3:
            continue
        try:
            h, known = max(3.0, float(t["building:levels"]) * 3.2), True
        except (KeyError, ValueError):
            # Height is not mapped for most buildings. Assume 1-4 storeys, stable per id.
            h, known = 3.2 * (1 + (e["id"] % 97) % (2 if area < 60 else 4)), False
        out.append({"p": r1(simple.tolist()), "h": round(h, 1), "k": int(known)})
    print(f"buildings: {len(out)}, height mapped for {sum(b['k'] for b in out)}")
    return out


def build_pois(elements):
    kinds = {"hospital": "hospital", "clinic": "clinic", "fire_station": "fire_station",
             "police": "police", "school": "school", "college": "school"}
    out, seen = [], set()
    for e in elements:
        t = e.get("tags", {})
        kind, name = kinds.get(t.get("amenity")), t.get("name")
        if not kind or not (name or kind == "fire_station"):
            continue
        pts = [e] if e["type"] == "node" else e.get("geometry") or []
        if not pts:
            continue
        xy = np.mean(local(pts), axis=0)
        name = (name or "Fire station").replace("Sation", "Station")  # typo in the source data
        if not inside(xy) or (name.lower(), kind) in seen:
            continue
        seen.add((name.lower(), kind))
        out.append({"kind": kind, "name": name, "x": round(float(xy[0]), 1), "y": round(float(xy[1]), 1)})
    print("pois:", Counter(p["kind"] for p in out), [p for p in out if p["kind"] == "fire_station"])
    return out


def build_water(elements):
    rivers, ponds, parks = [], [], []
    for e in elements:
        t = e.get("tags", {})
        if e["type"] != "way":
            continue
        pts = r1(local(e["geometry"]))
        if t.get("waterway") == "river":
            rivers.append({"name": t.get("name", "tributary"), "pts": pts})
        elif t.get("natural") == "water" and t.get("water") != "pool":
            ponds.append({"name": t.get("name", ""), "pts": pts})
        elif t.get("leisure") == "park":
            parks.append({"name": t.get("name", ""), "pts": pts})
    return rivers, ponds, parks


def main():
    osm, rasters, meteo = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    OUT.mkdir(parents=True, exist_ok=True)
    raw = json.loads(osm.read_text())
    el = raw["elements"]
    rivers, ponds, parks = build_water(el)
    city = {
        "attribution": "Map data (c) OpenStreetMap contributors, ODbL 1.0",
        "osm_timestamp": raw["osm3s"]["timestamp_osm_base"],
        "roads": build_roads(el), "buildings": build_buildings(el), "pois": build_pois(el),
        "rivers": rivers, "ponds": ponds, "parks": parks,
    }
    (OUT / "city.json").write_text(json.dumps(city, separators=(",", ":"), ensure_ascii=False))

    dem = np.load(rasters / "dem.npz")["dem"]
    # GLO-30 is a surface model: it includes roofs and trees. A low percentile over
    # 150 m approximates the ground between buildings. This is an estimate, not a DTM.
    ground = np.minimum(ndimage.gaussian_filter(ndimage.percentile_filter(dem, 25, size=5), 0.7), dem)
    np.savez_compressed(OUT / "terrain.npz", dsm=dem.astype("float32").round(2),
                        ground=ground.astype("float32").round(2))

    s1, s2 = np.load(rasters / "s1_vv.npz"), np.load(rasters / "s2.npz")
    db = {k: (10 * np.log10(np.maximum(s1[k], 1e-4))).round(1).astype("float16") for k in ("before", "during")}
    np.savez_compressed(OUT / "satellite.npz", s1_before=db["before"], s1_during=db["during"],
                        **{f"s2_{k}": s2[k] for k in ("green", "red", "blue", "nir")})

    daily = json.loads((meteo / "rain_daily.json").read_text())["daily"]
    flow = json.loads((meteo / "discharge.json").read_text())["daily"]
    assert daily["time"] == flow["time"]
    hourly = json.loads((meteo / "rain_hourly_2024.json").read_text())["hourly"]
    (OUT / "meteo.json").write_text(json.dumps({
        "attribution": "Weather data by Open-Meteo.com (CC BY 4.0): ERA5 reanalysis rainfall "
                       "(Copernicus/ECMWF) and GloFAS modelled river discharge (Copernicus EMS)",
        "rain_point": [22.42, 73.35], "discharge_point": [22.30, 73.19],
        "daily": {"start": daily["time"][0], "rain_mm": daily["precipitation_sum"],
                  "discharge_m3s": flow["river_discharge"]},
        "event_hourly": {"start": hourly["time"][0], "rain_mm": hourly["precipitation"]},
    }, separators=(",", ":")))
    for p in sorted(OUT.iterdir()):
        print(p.name, p.stat().st_size)


main()
