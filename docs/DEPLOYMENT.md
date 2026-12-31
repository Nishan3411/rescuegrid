# Deployment

RescueGrid is a simulation. Deploy it for demonstrations, teaching and exercises only. It must not be
used for real rescue decisions; the last section lists what would have to change first.

**Status:** the local run below was followed from a clean clone and is covered by the end-to-end test.
The container was built and run on linux/arm64: sign-in, incidents, planning, approval, start, PDF report and a restart with the
data kept. Footage processing in the container and linux/amd64 have not been tried. The TLS proxy section has not been tested either.

## Requirements

- Python 3.12, Node.js 24 or later (only to build the dashboard)
- About 1 GB of disk for packages, model and data, plus room for uploaded footage
- One CPU core is enough to serve the dashboard; footage processing uses `RESCUEGRID_THREADS` cores
- Internet access during setup only. After that nothing is fetched: map, terrain, satellite and
  weather data are in the repository, and the browser loads everything from this server

One process serves one exercise. State is in SQLite and the simulation clock runs in the process, so
do not start two servers on one data directory and do not raise the number of uvicorn workers.

## Local run

```bash
uv venv --python 3.12 .venv
uv pip install -r requirements.txt
.venv/bin/python scripts/fetch_model.py       # YOLOX-s, 36 MB, SHA-256 checked
(cd frontend && npm ci && npm run build)
PYTHONPATH=backend .venv/bin/python -m rescuegrid
```

Open http://127.0.0.1:7550. The first start creates four accounts (`observer`, `operator`,
`commander`, `admin`), prints their random passwords once and saves them in
`var/initial-credentials.txt` with mode 0600. Delete that file after noting them.

Stop with Ctrl+C or SIGTERM. The server finishes open requests, tells browsers to reconnect, stops a
running footage job, writes the SQLite log back and prints `state saved, shutdown complete`. A job
that was interrupted is marked failed and can be started again. Active missions continue from the
same second at the next start.

## Settings

All settings are environment variables, listed with their defaults in `.env.example`. The most
important ones:

| Variable | Default | Purpose |
|---|---|---|
| `RESCUEGRID_HOST`, `RESCUEGRID_PORT` | `127.0.0.1`, `7550` | Bind address |
| `RESCUEGRID_DATA_DIR` | `./var` | Database, uploads, first credentials |
| `RESCUEGRID_ALLOWED_HOSTS` | `127.0.0.1,localhost` | Accepted `Host` headers |
| `RESCUEGRID_SECURE_COOKIE` | `0` | Set to `1` behind HTTPS |
| `RESCUEGRID_DEMO_PASSWORD` | empty | Fixed password for the demo accounts, read only when the database is created |

## Container run

```bash
docker compose up --build -d
docker compose logs rescuegrid        # shows the generated passwords on the first start
curl http://127.0.0.1:7550/healthz
```

The image is built in stages: Node builds the dashboard, Python installs the packages and downloads
the model, and the final image contains neither Node nor npm. Base images are pinned by digest. The process runs as uid
10001 with a read-only root file system, no capabilities and one writable volume, `rescuegrid-data`,
mounted at `/data`. The port is published on the loopback interface only.

The container was last built before the present interface was made. The steps have not changed.

## The public site

`site/` is static and separate from the application. It needs no server of its own.

```bash
(cd frontend && npm ci)                        # the site uses its 3D code and styles
cd site && npm ci && npm run build             # result in site/out
SITE_BASE=/rescuegrid npm run build            # if it will live below a path
npm run check                                  # after a build without SITE_BASE
```

Upload `site/out` to any static host. It has not been deployed anywhere yet. `site/scripts/record.py` records its data again from the real
program; the results are in the repository, so this is needed only after a change to the engines.

## Health

`GET /healthz` needs no sign-in, queries the database and returns
`{"status":"ok","simulation":true,"model_present":true}`. With `model_present` false everything works
except footage processing.

## TLS

The server speaks plain HTTP. Before other machines can reach it, put a reverse proxy with a
certificate in front. With Caddy, which forwards WebSockets and the `Host` header by default:

```
rescuegrid.example.org {
    header Strict-Transport-Security "max-age=31536000"
    reverse_proxy 127.0.0.1:7550
}
```

Then set:

```
RESCUEGRID_ALLOWED_HOSTS=rescuegrid.example.org,127.0.0.1
RESCUEGRID_SECURE_COOKIE=1
```

Keep `127.0.0.1` in the list, since the container health check uses it. With another proxy, forward
the original `Host` header and allow WebSocket upgrades on `/ws`; the socket rejects a page whose
origin differs from the host. Sign-in throttling counts failures per client address and user name. A
proxy on the same machine is trusted for `X-Forwarded-For`. For any other address, set uvicorn's own
`FORWARDED_ALLOW_IPS` variable to that address.

## Accounts

An admin can add and disable accounts on the Settings page or through the API. Replace the shared demo accounts before anyone else gets access:

```bash
B=http://127.0.0.1:7550; H='X-RescueGrid: 1'; J='Content-Type: application/json'
curl -c jar -H "$H" -H "$J" -d '{"username":"admin","password":"..."}' $B/api/login
curl -b jar -H "$H" -H "$J" -d '{"username":"asha","password":"...","role":"commander"}' $B/api/users
curl -b jar -H "$H" -X POST $B/api/users/commander/disable
```

There is no password change function: create a new account and disable the old one. The person who
plans a mission can never approve it, so an exercise needs at least two people, one of them a
commander.

## Backup and restore

```bash
python scripts/backup.py save var backups/2026-01-31       # safe while the server runs
python scripts/backup.py restore backups/2026-01-31 var-restored
RESCUEGRID_DATA_DIR=var-restored PYTHONPATH=backend .venv/bin/python -m rescuegrid
```

Both commands refuse to write into an existing directory. The database stores no absolute paths, so a
backup can be restored on another machine or into the container. An automated test saves a backup from a running
application, restores it to a new directory and plays an uploaded video from it.

Do not copy `rescuegrid.db` alone while the server runs, because recent changes may still be in the
`-wal` file. A backup contains password hashes, session hashes and footage, so protect it like the
original.

In the container (not tested):

```bash
docker compose exec rescuegrid python scripts/backup.py save /data /data/backup-2026-01-31
docker compose cp rescuegrid:/data/backup-2026-01-31 ./backups/
```

## Upgrade

1. Save a backup.
2. Stop the server, check out the new version, and repeat the install and build commands.
3. Start it and check `/healthz`.

The schema version is stored in the database. A program that is older than the database refuses to
start instead of damaging it, so going back a version means restoring the backup from step 1. Version
1 is the only schema so far, so no migration exists yet.

## Before any real use

This is a student project, and no emergency service has reviewed it. At the very least, real use
would need:

- a flood model with surveyed terrain, drains, bridges and calibration against gauges, in place of
  the height-above-river fill used here;
- detection measured on real flood footage from the actual cameras, with an agreed miss rate and a
  search procedure that does not depend on the detector;
- real vehicle and boat limits, live road closures and real team data;
- positions checked against surveyed points, with real camera calibration and telemetry;
- approval of the priority formula by medical and rescue professionals;
- a privacy basis for storing images of people, with retention and deletion rules;
- individual accounts from an identity provider with a second factor, an external copy of the audit
  log, monitoring, off-site backups and a tested failover;
- video decoding in a separate sandboxed process, since uploaded files are now decoded inside the
  server by OpenCV;
- an independent security review, load tests and exercises with the people who would use it.
