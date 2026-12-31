# RescueGrid

A flood response digital twin of Vadodara: drone footage in, human-checked rescue missions out, all
of it simulated.

> **Simulation only. RescueGrid must not be used for real rescue decisions.** Teams, missions and drone flights are
> invented, the flood height is a scenario setting, and detection accuracy on real flood footage is unmeasured.

![The start of the site: a search drone over a flooded street at dusk](docs/images/site.webp)

![Mission control: the flooded city, teams and routes, and what waits for a decision](docs/images/home.webp)

## What it does and why

In a flood, drones can film faster than people can watch. The hard part is what follows: is that a
person, where exactly, who goes first, which roads still work, and who has agreed to it? RescueGrid
builds that whole chain on real open data for one city, and puts a person at the two points where a
machine should not decide alone. No detection counts until someone confirms it, and no mission starts
until a second person approves that exact plan.

It continues [AeroGuard](https://github.com/Nishan3411/Drone-Project), my earlier drone monitoring
dashboard, and adds the terrain, flood, routing, planning and approval layers that project lacked.

## Features

- **3D map** of a 6.0 × 6.6 km part of Vadodara with real terrain, 6,638 buildings and 865 km of roads. It needs
  no access token and no internet after setup.
- **Flood model** with a time slider. Water spreads from the river only where it can connect.
- **Footage processing**: sampled frames, person detection, tracking without duplicates, and ground
  positions with a 95 % error radius from the drone's pose.
- **Verification queue** where each candidate is confirmed, rejected, moved or joined with another.
- **Priority score** from seven visible factors with weights the commander can change.
- **Routing** with A* over flooded roads, for trucks and boats, with several stops.
- **Team allocation** under seat, medical kit and stop limits, shown next to a greedy baseline.
- **Drone surveys** with coverage lanes, battery, wind, separation and return to base.
- **Approval gate** enforced on the server and again in the database.
- **Live tracking** of simulated teams and drones over WebSocket. Positions can also arrive by MQTT.
- **Satellite layers**: Sentinel-1 radar before and during the real August 2024 flood, and Sentinel-2.
- **Forecast experiment** for river discharge against a persistence baseline.
- **Playback** of the whole exercise from its log, and a timeline of missions and events.
- **Messages** to residents, teams and hospitals that need a second person too. They are never sent.
- **Reports** in HTML and PDF, and a hash-chained audit log.
- **Night and day themes**, keyboard shortcuts, a command palette and a layout for phones.

| | |
|---|---|
| ![Camera feeds with detections drawn on the video](docs/images/feeds.webp) | ![Detection review with error circles on the map](docs/images/review.webp) |
| ![Priority list with points per factor](docs/images/priority.webp) | ![Commander reviewing a mission before approval](docs/images/approve.webp) |
| ![Drone survey plan with lanes](docs/images/fleet.webp) | ![Radar water compared with the flood model](docs/images/satellite.webp) |

The people in the first two pictures are cut-outs from CC BY 2.0 photographs, credited in
[samples/CREDITS.md](samples/CREDITS.md). [docs/DESIGN.md](docs/DESIGN.md) explains the interface and the site.

## Architecture

```mermaid
flowchart LR
  V[Drone video and telemetry] --> D[YOLOX detection]
  D --> T[Tracking and ground position]
  T --> H{{Person confirms}}
  H --> P[Priority]
  W[OSM, terrain, rain] --> F[Flood model]
  F --> T
  F --> P
  F --> R[Routing]
  P --> A[Allocation]
  R --> A
  A --> G{{Second person approves}}
  S[Drone survey plan] --> G
  G --> M[Simulated mission]
  M --> L[Live map]
  M --> Q[Report and audit log]
```

One FastAPI process holds the engines, a SQLite database and the WebSocket, and serves a static
Next.js and Three.js dashboard. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains each engine.

## Quick start

Needs [uv](https://docs.astral.sh/uv/), Python 3.12 and Node.js 24 or later.

```bash
uv venv --python 3.12 .venv
uv pip install -r requirements.txt
.venv/bin/python scripts/fetch_model.py          # 36 MB, checked against a pinned SHA-256
(cd frontend && npm ci && npm run build)
PYTHONPATH=backend .venv/bin/python -m rescuegrid
```

Open http://127.0.0.1:7550. The first start prints passwords for `observer`, `operator`, `commander`
and `admin`.

To walk through a full round:

1. As `operator`, open **Camera feeds** and scan the synthetic flight. This took 76 s on an Apple M5.
2. In **Detection review**, confirm or reject each candidate.
3. In **Resource allocation**, plan for the open incidents and send the plan for approval.
4. In a private window, sign in as `commander` and approve in **Mission approvals**.
5. As `operator`, start the missions, watch the map, and download the report from **Reports**.

To look around first, `.venv/bin/python scripts/demo.py` starts a second, disposable server on port 7552 with an
exercise already running. The password for all four accounts is `demo-password-1`. It does not touch `var/`.

## API example

The dashboard uses the same HTTP API. This output is from a real run, starting with one reported incident and
a submitted plan. Sign-in is shown in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#accounts).

```console
$ curl -b operator.jar -H 'X-RescueGrid: 1' -X POST $B/api/plans/submit
{"missions":[1]}
$ curl -b operator.jar -H 'X-RescueGrid: 1' -X POST $B/api/missions/1/start
{"detail":"mission cannot start: it is pending, not approved"}
$ curl -b operator.jar -H 'X-RescueGrid: 1' -H "$J" -d "{\"approve\":true,\"plan_hash\":\"$HASH\"}" $B/api/missions/1/decision
{"detail":"the operator role may not do this"}
$ curl -b commander.jar -H 'X-RescueGrid: 1' -H "$J" -d "{\"approve\":true,\"plan_hash\":\"$HASH\"}" $B/api/missions/1/decision
{"ok":true}
$ curl -b operator.jar -H 'X-RescueGrid: 1' -X POST $B/api/missions/1/start
{"ok":true}
```

## Design decisions

- **Height above the river, not a flood simulation.** One pass over the terrain answers every river stage, so the slider
  is instant. The price is no flow speed, ponding or drains.
- **Tracking on the ground, not in the image.** At two frames per second, people move further in the
  picture than their own width. Their ground position barely changes.
- **Two gates in the database.** Triggers refuse an unapproved start even if the application code has a bug.
- **Approval is tied to a hash** of the plan, so nobody can approve one route and run another.
- **YOLOX instead of a newer YOLO.** Its Apache-2.0 licence fits an MIT project. Ultralytics models are AGPL-3.0.
- **SQLite and one process.** This is enough for one exercise and starts with one command. It does not scale
  out.

## Tests and measured results

```bash
uv pip install -r requirements-dev.txt
.venv/bin/python -m pytest                       # 148 tests
(cd frontend && npx tsc --noEmit && npm test)    # type check and 19 tests
(cd frontend && npx playwright install chromium && npm run check)   # 25 views, 20 tasks in a browser
(cd frontend && npm ci) && (cd site && npm ci && npm run build && npm run check)   # the site
```

The end-to-end test starts the real server, uploads a video, runs the real model, confirms
detections, plans, is refused a start without approval, approves, follows the mission over
WebSocket, reads the report, stops the server with SIGTERM and checks that everything is still there
after a restart.

Measured on an Apple M5 (macOS arm64, 10 cores, 16 GB). Commands and full tables are in
[docs/EVALUATION.md](docs/EVALUATION.md).

| What | Data | Result |
|---|---|---|
| Person detection | COCO val2017, 400 images | AP50 0.72, recall 0.66, precision 0.90 |
| Person detection from drones | VisDrone val, 100 images | AP50 0.42, **recall 0.33**, precision 0.81 |
| Whole footage pipeline | Synthetic flight, 10 people | 10 found, 2 false or duplicate, median error 0.73 m |
| A* against Dijkstra | 100 routes, 14,992 edges | Equal cost, 42 % fewer nodes expanded |
| Optimiser against greedy | 500 random rounds | 5.9 % more value on average |
| Discharge forecast, 1 day | 918 days, 2019 to 2024 | 9 % less error than persistence, but **missed 29 of 43 high-flow days** (persistence 24) |

The synthetic flight is an easy test. The VisDrone row is the better guide to real use: the detector
misses two of three people, most of them very small in the picture.

## Project layout

```
backend/rescuegrid/   engines, API, database, vision/
backend/tests/        unit, API and end-to-end tests
frontend/             application (Next.js, Three.js); twin/ is the 3D city, styles/ the design tokens
site/                 public site (static, Next.js and Three.js), uses twin/ and styles/
data/vadodara/        map, terrain, satellite and weather extracts
samples/              two video clips with credits
scripts/              model download, backup, data/ preparation, eval/ measurements
docs/                 architecture, deployment, evaluation, design
```

## Deployment

[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) covers settings, TLS, backup, upgrade and what real use would require.
The container was run on linux/arm64: a mission could not start before a commander approved it, and it was still under way after a
restart. Footage processing has not been tried in the container, nor has linux/amd64.

## Limitations

- Accuracy on real flood footage is unmeasured. The real rescue clip has no telemetry, so an operator must place its people by hand.
- The flood extent is not validated. Radar sees too little water between buildings to confirm it.
- Terrain comes from a 30 m surface model with an estimate of the ground under buildings. Most building heights are
  assumed.
- Road speeds and the depths that trucks and boats can handle are assumptions. One-way streets are ignored.
- The river discharge data is GloFAS model output, not a gauge. The forecast does not drive the flood map.
- Simulated drones fly but do not detect people; footage is a separate input.
- Satellite layers are the bundled scenes. New ones need the scripts in `scripts/data`.
- MQTT was tested only with a small broker inside the test process.
- Uploaded videos are decoded inside the server process.
- Pages were checked in Chromium only, and not with a screen reader.
- There is no ROS 2, Gazebo or PostGIS integration.

## Roadmap

- Measure the detector on labelled aerial water-rescue images, then fine-tune it
- Replace the height-based fill with a shallow-water model on surveyed terrain
- Decode video in a sandboxed worker
- Plan assignment and stop order together

## Licence

The code is under the [MIT licence](LICENSE), © Nishant Panchal. Map data is © OpenStreetMap
contributors under the ODbL. Terrain, satellite and weather data, the detection model and the videos keep their own
licences, listed in [NOTICE.md](NOTICE.md) and [samples/CREDITS.md](samples/CREDITS.md).
