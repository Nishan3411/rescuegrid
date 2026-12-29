"""Draw the sign-in background: the flooded city as a survey sheet."""
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import zoom

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from rescuegrid.flood import FloodModel  # noqa: E402
from rescuegrid.world import World  # noqa: E402

w = World(ROOT / "data/vadodara")
f = FloodModel(w)
K = 8  # pixels per 30 m cell
z = zoom(w.ground, K, order=1)
t = np.clip((z - 23) / 20, 0, 1)[..., None]
img = np.array([198, 224, 214]) * (1 - t) + np.array([222, 236, 240]) * t
for lvl in np.arange(22, 50, 2.0):
    cs, _ = cv2.findContours((z > lvl).astype(np.uint8), cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    cv2.drawContours(img, cs, -1, (150, 178, 196), 1, cv2.LINE_AA)
img = img.astype(np.uint8)
k = K / 30


def px(p):
    q = np.asarray(p, float)
    return np.round(np.column_stack([q[:, 0], w.frame.height - q[:, 1]]) * k * 8).astype(np.int32)


for b in w.buildings:
    cv2.fillPoly(img, [px(b["p"])], (190, 200, 198), cv2.LINE_AA, 3)
d = cv2.GaussianBlur(zoom((f.depth(5.5) > 0).astype(np.float32), K, order=1), (0, 0), 3)
a = np.clip((d - 0.42) * 8, 0, 1)[..., None] * 0.78
img = (img * (1 - a) + np.array([168, 116, 40]) * a).astype(np.uint8)
for p, s in zip(w.roads.pts, w.roads.speed):
    if s * 3.6 >= 30:
        cv2.polylines(img, [px(p)], False, (90, 100, 104), 1, cv2.LINE_AA, 3)
cv2.imwrite(str(ROOT / "frontend/public/login-map.jpg"), img[200:1700], [cv2.IMWRITE_JPEG_QUALITY, 80])
