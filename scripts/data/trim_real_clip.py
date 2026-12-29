"""Trim and re-encode the real rescue footage credited in samples/CREDITS.md.

    python scripts/data/trim_real_clip.py <flood-rescue.webm>
"""

import sys
from fractions import Fraction
from pathlib import Path

import av

OUT = Path(__file__).resolve().parents[2] / "samples" / "chitravati_rescue.mp4"
START, END = 12.0, 43.0  # people stranded on a vehicle in the river

with av.open(sys.argv[1]) as src, av.open(str(OUT), "w", options={"movflags": "faststart"}) as dst:
    v = src.streams.video[0]
    out = dst.add_stream("libx264", rate=15)
    c = out.codec_context
    scale = min(1.0, 1280 / v.codec_context.width)
    c.width, c.height = (int(v.codec_context.width * scale) // 2 * 2, int(v.codec_context.height * scale) // 2 * 2)
    c.pix_fmt, c.options = "yuv420p", {"crf": "27", "preset": "slow"}
    nxt, count = START, 0
    for frame in src.decode(v):
        if frame.time is None or frame.time < nxt:
            continue
        if frame.time > END:
            break
        nxt += 1 / 15
        f = frame.reformat(c.width, c.height, "yuv420p")
        f.pts, count = count, count + 1
        f.time_base = Fraction(1, 15)
        for p in out.encode(f):
            dst.mux(p)
    for p in out.encode():
        dst.mux(p)
print(OUT, OUT.stat().st_size)
