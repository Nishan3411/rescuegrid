import asyncio
import json
import socket
import time

import paho.mqtt.client as mqtt
import paho.mqtt.publish as publish
import pytest
from amqtt.broker import Broker
from rescuegrid.live import ExternalPositions
from rescuegrid.mqtt import MqttIngest, parse_position


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_positions_travel_through_a_real_broker(world):
    """In-process amqtt broker, paho publisher, and our subscriber over TCP."""
    port, sink = free_port(), ExternalPositions()

    async def scenario():
        broker = Broker({"listeners": {"default": {"type": "tcp", "bind": f"127.0.0.1:{port}"}},
                         "plugins": {"amqtt.plugins.authentication.AnonymousAuthPlugin": {"allow_anonymous": True}}})
        await broker.start()
        ingest = MqttIngest(world, {"boat-1"}, sink, "127.0.0.1", port)
        ingest.start()
        try:
            async def until(cond, what):
                for _ in range(200):
                    if cond():
                        return
                    await asyncio.sleep(0.05)
                pytest.fail(what)

            await until(lambda: ingest.connected, "never connected")
            await asyncio.sleep(0.3)  # subscription acknowledgement
            lat, lon = world.frame.to_latlon(3000, 3000)

            def send(topic, payload):
                publish.single(topic, payload, qos=1, hostname="127.0.0.1", port=port, protocol=mqtt.MQTTv311)

            await asyncio.to_thread(send, "rescuegrid/teams/boat-1/position", json.dumps({"lat": lat, "lon": lon}))
            await asyncio.to_thread(send, "rescuegrid/teams/ghost/position", json.dumps({"lat": lat, "lon": lon}))
            await asyncio.to_thread(send, "rescuegrid/teams/boat-1/position", "not json")
            await until(lambda: ingest.accepted == 1 and ingest.rejected == 2, f"{ingest.accepted=} {ingest.rejected=}")
        finally:
            ingest.stop()
            await broker.shutdown()

    asyncio.run(scenario())
    assert sink.get("boat-1") == pytest.approx((3000, 3000), abs=0.01)
    assert sink.get("ghost") is None


@pytest.mark.parametrize("payload", [
    b"{}", b"[]", b'{"lat": 999, "lon": 73}', b'{"lat": 51.5, "lon": 0}', b'{"lat": NaN, "lon": 73}', b"x" * 2000,
])
def test_bad_payloads_are_rejected(world, payload):
    with pytest.raises((ValueError, KeyError, TypeError)):
        parse_position("rescuegrid/teams/boat-1/position", payload, world, {"boat-1"})


def test_stale_positions_expire():
    p = ExternalPositions(ttl=0.05)
    p.put("boat-1", 1, 2)
    assert p.get("boat-1") == (1, 2)
    time.sleep(0.08)
    assert p.get("boat-1") is None
