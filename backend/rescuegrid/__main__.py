"""Start the server: python -m rescuegrid"""

import logging

import uvicorn

from .api import create_app
from .config import Settings


def main() -> None:
    cfg = Settings()
    logging.basicConfig(level=cfg.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    print(f"RescueGrid (SIMULATION) on http://{cfg.host}:{cfg.port}", flush=True)
    uvicorn.run(create_app(cfg), host=cfg.host, port=cfg.port, log_level=cfg.log_level, timeout_graceful_shutdown=8,
                ws_max_size=65536, server_header=False)


if __name__ == "__main__":
    main()
