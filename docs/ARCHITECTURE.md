# Architecture

How the parts work and why they were built this way. Paths are relative to `backend/rescuegrid/`
unless they start with `frontend/`.

## Shape of the system

One Python process serves the API, the WebSocket and the built dashboard. It owns one SQLite file.
There is no broker, cache or separate worker, because one exercise with a handful of users does not
need them, and a reviewer can start everything with one command.

| Module | Job |
|---|---|
| `geo.py`, `world.py` | Coordinates, terrain rasters, road graph, buildings |
| `flood.py` | Water extent and depth at any river stage; the scenario hydrograph |
| `routing.py`, `planner.py` | Shortest paths under water; plans with timelines |
| `allocation.py`, `priority.py` | Who goes where; which incident first |
| `drones.py` | Survey flight simulation |
| `vision/` | Detector, camera model, tracker, footage pipeline |
| `forecast.py`, `satellite.py` | Discharge experiment; Sentinel layers |
| `store.py`, `auth.py`, `ops.py` | Database and triggers; accounts; all state changes |
| `live.py`, `mqtt.py` | Clock and WebSocket fan-out; optional position input |
| `api.py`, `report.py` | HTTP surface; HTML and PDF reports |

`ops.py` is the only module that changes state. The API layer checks roles and input shape and
calls it. The engine modules are pure functions of their inputs, so most tests need no server.

## Coordinates

Everything is computed in metres in a local frame: UTM zone 43N shifted to the south-west corner of
a 6.0 × 6.6 km window. `geo.py` implements the transverse Mercator series itself so
that PROJ is not needed at run time; tests compare it with reference values and check the round trip. Rasters have
30 m cells, 220 rows by 200 columns, with row 0 in the north.

## Flood model

A flat water plane does not work, because the river falls by metres across the map. Each cell stores
its **height above nearest drainage** (HAND): ground height minus river surface height at the nearest
river point. The river profile is the lowest DEM value near the channel, forced to fall downstream by
an isotonic fit.

A cell floods at stage *s* if a path of cells leads to it from the channel on which every HAND value is below
*s*. That smallest stage is a minimax path cost. A single priority-flood pass (Dijkstra with `max`
in place of `+`) computes it once for all 44,000 cells. Afterwards:

```
wet(s)   = fill_stage < s
depth(s) = s - hand
```

The time slider is therefore a comparison per cell. The browser downloads the two grids once
and evaluates them itself (`frontend/lib/flood.ts`), so dragging the slider needs no request.

Two corrections matter:

- **Bridges.** The elevation model shows the river bed under a bridge, so at first every bridge was "flooded" at
  1 m and 83 % of the network was cut off. Road samples on channel cells now use the 75th percentile of
  the surrounding bank heights, and bridge decks are assumed to stay dry.
- **Roofs and trees.** Copernicus GLO-30 is a surface model. A percentile filter estimates the ground
  between buildings. It is an estimate, not a terrain survey.

The hydrograph takes its timing from real hourly ERA5 rain of August 2024 routed through two linear
reservoirs. The crest height is a scenario setting. The model has no momentum, ponding, drains or
travel time.

## Routing

The graph has 11,362 nodes and 14,992 edges. A mode turns water depth into speed: a truck slows between
0.1 and 0.5 m and stops above that; a boat is towed when dry, waded in the same band, and motors above it. The
maximum depth along each edge decides.

A* uses `rate × straight-line distance`, where `rate` is the smallest seconds-per-metre of any
usable edge at the present depth. No path can beat that rate, so the bound never overestimates, and it obeys
the triangle inequality, so no node is reopened. Tests check equal cost to Dijkstra over many random pairs, modes and
stages. Dijkstra also runs one-to-all to fill the travel-time matrix.

Plans use the highest stage expected in the next two hours, not the present one. Otherwise a
route could be cut while the team is on it.

## Priority

Seven factors between 0 and 1 are combined as a weighted average and scaled to 100. Each contribution is
returned with the score and shown as a bar. The commander can change the weights, and the change is
audited. A learned score was rejected: there is no data to learn from, and nobody could check it.

## Allocation

Assigning incidents to teams with seats, medical kits and a stop limit is a generalised assignment
problem. `scipy.optimize.milp` (HiGHS) maximises priority discounted by travel time, `exp(-t / 45 min)`.
The greedy baseline takes incidents in priority order and gives each to its best team with room. The dashboard shows both. Tests
compare the solver with brute force on small instances.

Order within a team (at most four stops) comes from trying all permutations, minimising
priority-weighted arrival time. The split into assignment, then ordering, is a simplification: a joint
model could find better plans when incidents of one team are far apart.

Hospitals come from OSM, where an eye clinic and a general hospital carry the same tag. Names that
state a single speciality are skipped. This is a rough filter.

## Footage pipeline

1. **Sampling.** Two frames per second, decoded in order, since seeking is unreliable in many files.
2. **Detection.** YOLOX-s runs on the whole frame and on overlapping 640-pixel tiles; results are
   merged by non-maximum suppression. YOLOX was chosen for its Apache-2.0 licence. The more common
   Ultralytics models are AGPL-3.0.
3. **Position.** A ray through the foot of each box is intersected with ground, roofs and water
   surface. Errors of position, height, angles, pixel and surface go through a numerical Jacobian to a
   2 × 2 covariance; the 95 % radius comes from its larger eigenvalue.
4. **Tracking.** At two frames per second a moving drone shifts people by more than their own width,
   so image overlap fails. Boxes are matched on the ground instead (Hungarian assignment, gate
   following the uncertainty). That also recognises a person who leaves the view and returns. Without
   telemetry, a constant-velocity pixel tracker is used and an operator must place the person on the map.
5. **Candidates.** Tracks with fewer than three sightings are dropped and counted in the result.

A track's covariance is not divided by the number of sightings. A heading error is the same in every
frame, so averaging would promise precision that is not there.

## Human decisions

There are two gates. Each is enforced twice, in `ops.py` with a readable error and in SQLite triggers
that no code path can bypass.

**Detection to incident.** A detection is inserted as `pending`. Only a reviewed detection can create an incident, and
only incidents are prioritised or planned.

**Plan to mission.**

```mermaid
stateDiagram-v2
    [*] --> pending: operator submits
    pending --> approved: another person approves this plan hash
    pending --> rejected
    pending --> cancelled
    approved --> active: start, route checked again
    approved --> cancelled
    active --> completed
    active --> aborted
```

- The approver must differ from the author and must send the SHA-256 of the plan they saw. Triggers forbid
  changing a submitted plan.
- At the start, the route is checked against the current forecast stage. If water has closed it, the start is refused.
- Under way, a mission holds when an edge ahead becomes impassable and resumes when it reopens.

The audit log is append-only by trigger and hash-chained. The chain reveals an edited or removed row
in the middle. It does not reveal a cut-off tail, and someone who can write the file can rebuild it. An
external copy would be needed for stronger evidence.

## Drone simulation

Lanes run along the longer side with 20 % overlap and are divided among the drones. Drone *i* flies 12 m
above drone *i − 1*, and height changes happen only in a cylinder over the base that one drone holds at a
time. The cylinder must be empty before it is taken, and all other drones hover outside until it is released.
A separate check measures separation at every step. It earned its place: an earlier version let a
descending drone pass through one that waited above the base, which a sweep of random layouts exposed.

The battery model uses constant power for climb, cruise and hover. A drone turns back when its energy
equals the cost of flying home against the wind plus the reserve. The whole flight is computed when
planned, with a seeded wind, so the commander approves exactly what is played back. The drones do not detect
people; footage is a separate input.

## Time, state and restart

The engine ticks twice per second and moves scenario time by real time × speed. Positions during a mission are never stored:
they follow from the stored plan and the `elapsed` value. A restart therefore continues where
it stopped, and there is no second copy of the state to disagree. The end-to-end test stops the real
process with SIGTERM and checks this.

Every WebSocket client has a queue of 32 messages. A slow client loses the oldest ones and never
delays others.

## Security

- argon2id passwords; session tokens stored only as SHA-256; `HttpOnly`, `SameSite=Strict` cookies.
- State-changing requests need an `X-RescueGrid` header, which a foreign form cannot send. The
  WebSocket checks its origin.
- Host allow-list, size limits before the body is read, strict Content Security Policy with hashes
  for the inline scripts of the Next.js export.
- Uploads get random names, are size-limited and must decode as video. Decoding happens inside the
  server process, which is the largest remaining risk.
- MQTT positions only move markers. They cannot create, approve or start anything.

## Dashboard

Next.js is exported as static files, so no Node process runs in production. The map is plain Three.js (`frontend/lib/scene.ts`) and
renders only when something changes. Its layers (ground, water, buildings, roads, models, weather) are in `frontend/twin/`. One
scene serves all pages. Terrain, buildings and roads come from the API as arrays; no
tile server or access token is involved. Heights are drawn at 2.5 times scale, as the map states.

Each page has its own address, and so has what is selected on it. The policy hashes for inline scripts are computed per page when the
server starts, so restart it after a new build of the interface.

Messages follow the rule of the missions: they are written by one person and approved by another, in the server and in a trigger. There is no code that sends them.

Playback repeats the audit log. Positions follow from the approved plans and from mission progress, which the server records about every 20 scenario seconds.

## Site

`site/` is a separate static site. It imports the 3D layers, the tokens and the mark from `frontend/` through an alias, and one copy of
React and Three.js from its own packages. `site/scripts/record.py` writes what it shows: `public/twin.bin` (the city and its flood grid,
packed to 0.4 MB) and `data/recorded.json` (floods by river height, candidates against the truth, a simulated search, a plan, and refusals).

## Known weak points

- Aborting a mission leaves people already taken aboard in the state "on board".
- One footage job runs at a time, in a thread of the server.
- One-way streets are ignored; road speeds and depth limits are assumptions.
- Most building heights are assumed, since OSM has only a few. This shifts positions computed on roofs.
