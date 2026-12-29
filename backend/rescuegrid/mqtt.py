"""Optional MQTT ingestion of team positions.

Topic ``rescuegrid/teams/<team id>/position`` with a JSON payload
``{"lat": 22.30, "lon": 73.19}``. Off unless RESCUEGRID_MQTT_HOST is set.
A position only moves a marker; it can never create, approve or start anything.
"""

from __future__ import annotations

import json
import logging
import math

import paho.mqtt.client as mqtt

from .live import ExternalPositions
from .world import World

log = logging.getLogger("rescuegrid")
TOPIC = "rescuegrid/teams/+/position"
MAX_PAYLOAD = 1024


def parse_position(topic: str, payload: bytes, world: World, teams: set[str]) -> tuple[str, float, float]:
    parts = topic.split("/")
    if len(parts) != 4 or parts[2] not in teams:
        raise ValueError("unknown team")
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("payload too large")
    d = json.loads(payload)
    if not isinstance(d, dict):
        raise ValueError("payload must be an object")
    lat, lon = float(d["lat"]), float(d["lon"])
    if not (math.isfinite(lat) and math.isfinite(lon) and abs(lat) <= 90 and abs(lon) <= 180):
        raise ValueError("invalid coordinates")
    x, y = world.frame.to_local(lat, lon)
    if not world.frame.contains(x, y):
        raise ValueError("position outside the mapped area")
    return parts[2], x, y


class MqttIngest:
    def __init__(self, world: World, teams: set[str], sink: ExternalPositions, host: str, port: int,
                 user: str = "", password: str = "", tls: bool = False):
        self.world, self.teams, self.sink = world, teams, sink
        self.accepted = self.rejected = 0
        self.connected = False
        c = self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        if user:
            c.username_pw_set(user, password)
        if tls:
            c.tls_set()
        c.on_connect, c.on_disconnect, c.on_message = self._up, self._down, self._message
        c.reconnect_delay_set(1, 30)
        c.connect_async(host, port, keepalive=30)

    def start(self) -> None:
        self.client.loop_start()

    def stop(self) -> None:
        self.client.disconnect()
        self.client.loop_stop()

    def _up(self, client, _userdata, _flags, reason, _props) -> None:
        self.connected = not reason.is_failure
        if self.connected:
            client.subscribe(TOPIC, qos=1)
            log.info("MQTT connected")
        else:
            log.warning("MQTT connection refused: %s", reason)

    def _down(self, *_args) -> None:
        self.connected = False

    def _message(self, _client, _userdata, msg) -> None:
        try:
            self.sink.put(*parse_position(msg.topic, msg.payload, self.world, self.teams))
            self.accepted += 1
        except (ValueError, KeyError, TypeError) as e:
            self.rejected += 1
            log.debug("MQTT message rejected: %s", e)
