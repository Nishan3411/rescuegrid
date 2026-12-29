# NOT YET BUILT OR TESTED: Docker was not available on the machine where this project was written.
# The commands inside mirror the local setup, which is tested.

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS web
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS deps
WORKDIR /app
RUN python -m venv /opt/venv
COPY requirements.txt ./
RUN /opt/venv/bin/pip install --no-cache-dir -r requirements.txt
COPY backend/rescuegrid/ backend/rescuegrid/
COPY scripts/fetch_model.py scripts/
# Downloads YOLOX-s (Apache-2.0) and fails the build if its SHA-256 is not the pinned one.
RUN /opt/venv/bin/python scripts/fetch_model.py yolox_s

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
RUN useradd --system --uid 10001 --no-create-home rescuegrid \
    && install -d -o rescuegrid -g rescuegrid -m 0700 /data
WORKDIR /app
COPY --from=deps /opt/venv /opt/venv
COPY --from=deps /app/models models
COPY backend/rescuegrid/ backend/rescuegrid/
COPY data/ data/
COPY samples/ samples/
COPY scripts/backup.py scripts/
COPY LICENSE NOTICE.md ./
COPY --from=web /src/out frontend/out
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONPATH=/app/backend \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    RESCUEGRID_HOST=0.0.0.0 \
    RESCUEGRID_PORT=7550 \
    RESCUEGRID_DATA_DIR=/data
USER rescuegrid
VOLUME /data
EXPOSE 7550
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD ["python", "-c", "import os,urllib.request as u; u.urlopen('http://127.0.0.1:'+os.environ['RESCUEGRID_PORT']+'/healthz', timeout=4)"]
STOPSIGNAL SIGTERM
CMD ["python", "-m", "rescuegrid"]
