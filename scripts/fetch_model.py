"""Download a YOLOX model (Apache-2.0) into models/ and verify its SHA-256.

    python scripts/fetch_model.py [yolox_s|yolox_tiny|yolox_nano]
"""

import hashlib
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from rescuegrid.vision.detector import MODELS  # noqa: E402


def main() -> int:
    name = sys.argv[1] if len(sys.argv) > 1 else "yolox_s"
    if name not in MODELS:
        print(f"unknown model {name!r}; choose from {', '.join(MODELS)}")
        return 2
    spec, target = MODELS[name], ROOT / "models" / MODELS[name].file
    if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == spec.sha256:
        print(f"{target} already present and verified")
        return 0
    target.parent.mkdir(exist_ok=True)
    print(f"downloading {spec.url}")
    with urllib.request.urlopen(spec.url, timeout=300) as r:  # noqa: S310 - pinned https URL
        data = r.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != spec.sha256:
        print(f"SHA-256 mismatch: expected {spec.sha256}, got {digest}; nothing written")
        return 1
    target.write_bytes(data)
    print(f"wrote {target} ({len(data) / 1e6:.1f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
