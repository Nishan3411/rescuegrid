"""Download the COCO val2017 images listed in coco_selection.json into a folder.

    python scripts/eval/get_coco.py <folder>

The images keep their own Flickr licences, several of which do not allow
redistribution, so they are fetched when needed and never committed.
"""

import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOST = "https://s3.amazonaws.com/images.cocodataset.org/val2017/"


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    chosen = json.loads(Path(__file__).with_name("coco_selection.json").read_text())

    def fetch(image_id: int) -> None:
        path = out / f"{image_id:012d}.jpg"
        if not path.exists():
            with urllib.request.urlopen(HOST + path.name, timeout=60) as r:  # noqa: S310 - fixed https host
                path.write_bytes(r.read())

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(fetch, chosen["pos"] + chosen["neg"]))
    print(f"{len(list(out.glob('*.jpg')))} images in {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
