from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402
from rescuegrid.api import create_app  # noqa: E402
from rescuegrid.config import Settings  # noqa: E402
from rescuegrid.flood import FloodModel  # noqa: E402
from rescuegrid.world import World  # noqa: E402

PASSWORD = "test-password-1"
CSRF = {"X-RescueGrid": "1"}


@pytest.fixture(scope="session")
def world() -> World:
    return World(ROOT / "data" / "vadodara")


@pytest.fixture(scope="session")
def flood(world) -> FloodModel:
    return FloodModel(world)


class Client(TestClient):
    """Test client that signs in as one role and sends the CSRF header."""

    def as_(self, role: str) -> Client:
        self.cookies.clear()
        r = self.post("/api/login", json={"username": role, "password": PASSWORD})
        assert r.status_code == 200, r.text
        return self


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(data_dir=tmp_path / "var", demo_password=PASSWORD, allowed_hosts=["testserver", "127.0.0.1"], mqtt_host="",
                    static_dir=tmp_path / "no-ui")


@pytest.fixture
def client(settings):
    with Client(create_app(settings), headers=CSRF) as c:
        yield c
