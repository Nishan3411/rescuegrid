"""Settings, all from environment variables (see .env.example)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _env(name: str, default: str) -> str:
    return os.environ.get(f"RESCUEGRID_{name}", default)


def _flag(name: str, default: str = "0") -> bool:
    return _env(name, default).strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class Settings:
    host: str = field(default_factory=lambda: _env("HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: int(_env("PORT", "7550")))
    data_dir: Path = field(default_factory=lambda: Path(_env("DATA_DIR", str(ROOT / "var"))))
    world_dir: Path = field(default_factory=lambda: ROOT / "data" / "vadodara")
    samples_dir: Path = field(default_factory=lambda: ROOT / "samples")
    model_dir: Path = field(default_factory=lambda: Path(_env("MODEL_DIR", str(ROOT / "models"))))
    model: str = field(default_factory=lambda: _env("MODEL", "yolox_s"))
    threads: int = field(default_factory=lambda: int(_env("THREADS", "4")))
    static_dir: Path = field(default_factory=lambda: Path(_env("STATIC_DIR", str(ROOT / "frontend" / "out"))))
    demo_password: str = field(default_factory=lambda: _env("DEMO_PASSWORD", ""))
    session_hours: float = field(default_factory=lambda: float(_env("SESSION_HOURS", "12")))
    secure_cookie: bool = field(default_factory=lambda: _flag("SECURE_COOKIE"))
    allowed_hosts: list[str] = field(
        default_factory=lambda: [h.strip() for h in _env("ALLOWED_HOSTS", "127.0.0.1,localhost").split(",") if h.strip()]
    )
    max_upload_mb: int = field(default_factory=lambda: int(_env("MAX_UPLOAD_MB", "100")))
    mqtt_host: str = field(default_factory=lambda: _env("MQTT_HOST", ""))
    mqtt_port: int = field(default_factory=lambda: int(_env("MQTT_PORT", "1883")))
    mqtt_user: str = field(default_factory=lambda: _env("MQTT_USER", ""))
    mqtt_password: str = field(default_factory=lambda: _env("MQTT_PASSWORD", ""))
    mqtt_tls: bool = field(default_factory=lambda: _flag("MQTT_TLS"))
    log_level: str = field(default_factory=lambda: _env("LOG_LEVEL", "info"))
