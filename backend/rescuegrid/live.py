"""Live loop and WebSocket fan-out."""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time

from .ops import Operations
from .planner import position_at

log = logging.getLogger("rescuegrid")


class Hub:
    """Broadcasts JSON events. Slow clients lose old frames, never block others."""

    MAX_QUEUE = 32

    def __init__(self):
        self._clients: set[asyncio.Queue[str | None]] = set()
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def join(self) -> asyncio.Queue[str | None]:
        q: asyncio.Queue[str | None] = asyncio.Queue(self.MAX_QUEUE)
        self._clients.add(q)
        return q

    def leave(self, q) -> None:
        self._clients.discard(q)

    @property
    def clients(self) -> int:
        return len(self._clients)

    def send(self, event: dict) -> None:
        text = json.dumps(event, separators=(",", ":"))
        for q in list(self._clients):
            if q.full():
                q.get_nowait()
            q.put_nowait(text)

    def send_threadsafe(self, event: dict) -> None:
        if self._loop and not self._loop.is_closed():
            self._loop.call_soon_threadsafe(self.send, event)

    def close(self) -> None:
        for q in list(self._clients):
            if q.full():
                q.get_nowait()
            q.put_nowait(None)


class ExternalPositions:
    """Latest positions received over MQTT, forgotten after ``ttl`` seconds."""

    def __init__(self, ttl: float = 60.0):
        self.ttl, self._pos, self._lock = ttl, {}, threading.Lock()

    def put(self, team: str, x: float, y: float) -> None:
        with self._lock:
            self._pos[team] = (x, y, time.monotonic())

    def get(self, team: str) -> tuple[float, float] | None:
        with self._lock:
            p = self._pos.get(team)
        return p[:2] if p and time.monotonic() - p[2] <= self.ttl else None


def snapshot(ops: Operations, external: ExternalPositions) -> dict:
    """Everything that moves, at the current scenario time."""
    active = ops.store.all("SELECT * FROM missions WHERE status='active' ORDER BY id")
    by_team = {m["team_id"]: m for m in active if m["kind"] == "rescue"}
    teams = []
    for t in ops.teams():
        m, src = by_team.get(t["id"]), "simulated"
        x, y = position_at(m["plan"], m["elapsed"]) if m else (t["x"], t["y"])
        ext = external.get(t["id"])
        if ext:
            (x, y), src = ext, "mqtt"
        teams.append({"id": t["id"], "name": t["name"], "mode": t["mode"], "x": round(x, 1), "y": round(y, 1),
                      "state": t["state"], "mission": t["mission_id"], "source": src, "held": bool(m and m["held"])})
    drones = []
    for m in active:
        if m["kind"] != "survey":
            continue
        p = m["plan"]
        for d in p["drones"]:
            i = min(int(m["elapsed"] / p["dt"]), len(d["track"]) - 1)
            x, y, z, bat, state = d["track"][i]
            drones.append({"id": d["id"], "mission": m["id"], "x": x, "y": y, "alt": z, "battery": bat, "state": state})
    return {
        "type": "tick", "hour": round(ops.hour, 4), "stage": round(ops.stage(), 3), "running": ops.store.get("running"),
        "speed": ops.store.get("speed"), "teams": teams, "drones": drones,
        "missions": [{"id": m["id"], "elapsed": round(m["elapsed"], 1), "total": m["plan"]["total_s"], "held": m["held"]} for m in active],
    }


class Engine:
    """Advances scenario time. State lives in the store, so a restart resumes."""

    TICK = 0.5

    def __init__(self, ops: Operations, hub: Hub, external: ExternalPositions):
        self.ops, self.hub, self.external = ops, hub, external
        self._stop = asyncio.Event()

    async def run(self) -> None:
        last = time.monotonic()
        while not self._stop.is_set():
            try:
                await asyncio.wait_for(self._stop.wait(), self.TICK)
                break
            except TimeoutError:
                pass
            now = time.monotonic()
            # Cap the step so a suspended laptop does not jump hours ahead.
            real, last = min(now - last, 2.0), now
            try:
                events = await asyncio.to_thread(self._step, real)
            except Exception:  # noqa: BLE001 - one bad tick must not stop the clock
                log.exception("simulation tick failed")
                continue
            for e in events:
                self.hub.send(e)

    def _step(self, real: float) -> list[dict]:
        events: list[dict] = []
        if self.ops.store.get("running"):
            events = self.ops.advance(real * self.ops.store.get("speed"))
        if events:
            events.append({"type": "refresh", "what": "missions"})
        if self.hub.clients:
            events.append(snapshot(self.ops, self.external))
        return events

    def stop(self) -> None:
        self._stop.set()
