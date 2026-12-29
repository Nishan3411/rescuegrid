"""Back up or restore a RescueGrid data directory.

    python scripts/backup.py save <data dir> <new backup dir>
    python scripts/backup.py restore <backup dir> <new data dir>

``save`` may run while the server is up: SQLite's online backup gives a
consistent copy of the database, and uploaded files never change once written.
Uploads are copied after the database, so every row finds its file.
``restore`` needs a target that does not exist yet and never overwrites.
"""

from __future__ import annotations

import shutil
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

DB = "rescuegrid.db"


def copy(src: Path, dst: Path) -> None:
    if not (src / DB).is_file():
        raise SystemExit(f"{src} holds no {DB}")
    dst.mkdir(parents=True, mode=0o700)  # fails if it exists
    with closing(sqlite3.connect(src / DB)) as a, closing(sqlite3.connect(dst / DB)) as b:
        a.backup(b)
        if b.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise SystemExit("the copied database failed its integrity check")
    (dst / DB).chmod(0o600)
    if (src / "uploads").is_dir():
        shutil.copytree(src / "uploads", dst / "uploads")


def main() -> int:
    if len(sys.argv) != 4 or sys.argv[1] not in ("save", "restore"):
        print(__doc__)
        return 2
    src, dst = Path(sys.argv[2]), Path(sys.argv[3])
    if dst.exists():
        print(f"{dst} already exists; choose a new directory")
        return 1
    copy(src, dst)
    print(f"{'saved' if sys.argv[1] == 'save' else 'restored'} {src} -> {dst}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
