"""Render the synthetic drone clip that ships in samples/.

    python scripts/data/render_clip.py <coco instances_val2017.json> <coco image dir>

The clip shows real OpenStreetMap building footprints standing in the modelled
flood, seen by a pinhole camera on a simulated flight. The people are cut-outs
of real photographs (COCO val2017, only images under CC BY 2.0), placed as
upright billboards at known positions. That gives exact ground truth, so the
whole footage pipeline can be scored. It is synthetic footage and says so in
every frame.

Outputs: samples/synthetic_flood.mp4, its telemetry (true pose plus simulated
GPS/IMU noise), its ground truth, and the attribution of every cut-out.
"""

import json
import math
import sys
from pathlib import Path

import av
import cv2
import numpy as np
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from rescuegrid.flood import FloodModel, Hydrograph  # noqa: E402
from rescuegrid.vision.camera import Intrinsics, Pose, PoseSigma, axes, project  # noqa: E402
from rescuegrid.world import World  # noqa: E402

SEED, FPS, SECONDS = 11, 10, 48
HOUR, PEAK = 62.0, 6.0
CX, CY = 5655.0, 4962.0
CAM = Intrinsics(1920, 1080, 60.0)
SPEED, AGL, PITCH = 5.0, 30.0, -40.0
CUTS = [19, 23, 41, 48, 54, 63, 64, 67, 76, 78, 82, 97]
TRUE_NOISE = PoseSigma(xy=1.2, z=1.0, yaw=1.2, pitch=0.5, roll=0.5)
OUT = ROOT / "samples"
rng = np.random.default_rng(SEED)


def noise(shape, scales):
    out = sum(a * gaussian_filter(rng.standard_normal(shape), s, mode="wrap") * s for s, a in scales)
    return (out - out.mean()) / out.std()


def cutouts(ann_path, img_dir):
    d = json.loads(Path(ann_path).read_text())
    meta = {i["id"]: i for i in d["images"]}
    ok = [a for a in d["annotations"] if a["category_id"] == 1 and not a["iscrowd"]
          and meta[a["image_id"]]["license"] == 4 and len(a["segmentation"]) == 1 and a["bbox"][3] > 200
          and 2.2 < a["bbox"][3] / a["bbox"][2] < 4 and a["bbox"][1] > 5
          and a["bbox"][1] + a["bbox"][3] < meta[a["image_id"]]["height"] - 5]
    out, credit = [], []
    for i in CUTS:
        a, m = ok[i], meta[ok[i]["image_id"]]
        img = cv2.imread(str(Path(img_dir) / m["file_name"]))
        mask = np.zeros(img.shape[:2], np.uint8)
        cv2.fillPoly(mask, [np.round(np.reshape(a["segmentation"][0], (-1, 2))).astype(np.int32)], 255)
        x, y, w, h = map(int, a["bbox"])
        alpha = cv2.GaussianBlur(cv2.erode(mask, np.ones((3, 3))), (3, 3), 0)
        out.append(np.dstack([img, alpha])[y:y + h, x:x + w])
        credit.append({"coco_image_id": m["id"], "source": m["flickr_url"],
                       "licence": "CC BY 2.0", "changes": "person cut out, scaled, recompressed"})
    return out, credit


def main():
    ann, imgs = sys.argv[1:3]
    world = World(ROOT / "data" / "vadodara")
    flood = FloodModel(world)
    rain = json.loads((ROOT / "data/vadodara/meteo.json").read_text())["event_hourly"]["rain_mm"][96:240]
    stage = Hydrograph(rain, PEAK).stage(HOUR)
    water = flood.water_z_at(CX, CY, stage)

    blds = []
    for b in world.buildings:
        p = np.asarray(b["p"], float)
        if np.abs(p.mean(0) - (CX, CY)).max() < 170:
            # Same roof rule as World.surface_patch: height above the median ground.
            base = float(np.median(world.ground_at(p[:, 0], p[:, 1])))
            top = max(base + b["h"], water + 2.4)
            shade = rng.uniform(0.75, 1.1)
            wall = np.array([[150, 170, 185], [140, 160, 200], [175, 180, 180], [130, 150, 170]][rng.integers(4)]) * shade
            blds.append((p, top, wall, np.array([165, 170, 172]) * rng.uniform(0.7, 1.1), base + b["h"] > water + 1.5))

    # Two parallel passes in opposite directions, so every person is seen twice.
    half, off = SPEED * SECONDS / 4 - 6, 13.0

    def pose(t):
        leg = SECONDS / 2
        turn = 5.0
        u = t if t < leg else t - leg
        s = -half + 2 * half * min(1.0, u / (leg - turn / 2))
        yaw = 90.0 if t < leg else 270.0
        if leg - turn / 2 < t < leg + turn / 2:
            w = (t - leg + turn / 2) / turn
            yaw = 90 + 180 * w
            return Pose(CX + half, CY - off + 2 * off * w, water + AGL, yaw, PITCH, 0)
        if t >= leg:
            s = half - 2 * half * (t - leg - turn / 2) / (leg - turn / 2)
        return Pose(CX + s, CY + (-off if t < leg else off), water + AGL, yaw,
                    PITCH + 1.2 * math.sin(t * 0.9), 1.0 * math.sin(t * 0.6))

    sprites, credit = cutouts(ann, imgs)
    # Roof people stand 1.2 m inside the parapet; waders are cut at the water line.
    people, used = [], []
    roofs = [b for b in blds if b[4] and cv2.contourArea(b[0].astype(np.float32)) > 45
             and abs(b[0].mean(0)[0] - CX) < half - 5 and abs(b[0].mean(0)[1] - CY) < 28]
    rng.shuffle(roofs)
    for b in roofs:
        c = b[0].mean(0)
        if cv2.pointPolygonTest(b[0].astype(np.float32), (float(c[0]), float(c[1])), True) < 1.2:
            continue
        if all(math.dist(c, q) > 14 for q in used):
            people.append((c, b[1], 1.0, "roof"))
            used.append(c)
        if len(people) == 6:
            break
    while len(people) < 10:
        c = np.array([CX + rng.uniform(-half + 4, half - 4), CY + rng.uniform(-24, 24)])
        clear = min(-cv2.pointPolygonTest(b[0].astype(np.float32), (float(c[0]), float(c[1])), True) for b in blds)
        if clear > 3.5 and all(math.dist(c, q) > 12 for q in used):
            people.append((c, water, 0.62, "water"))
            used.append(c)
    print("stage", round(stage, 2), "water z", round(water, 2), "buildings", len(blds), "people", len(people))

    # Water texture on the plane, 0.1 m per texel.
    n, res = 3400, 0.1
    # Short crests in one dominant direction over broad, faint sediment patches.
    ripple = gaussian_filter(rng.standard_normal((n, n)), (1.6, 5.0), mode="wrap")
    chop = gaussian_filter(rng.standard_normal((n, n)), (4.0, 11.0), mode="wrap")
    patch = cv2.resize(noise((n // 8, n // 8), ((14, 1.0), (40, 1.2))).astype(np.float32), (n, n))
    tex = 0.9 * ripple / ripple.std() + 0.7 * chop / chop.std() + 0.6 * patch
    tex = np.clip(np.array([92, 108, 116])[None, None] + tex[..., None] * np.array([6.5, 6.5, 6.5]), 0, 255).astype(np.uint8)
    for _ in range(260):  # floating debris
        p = rng.uniform(0, n, 2)
        cv2.ellipse(tex, tuple(int(v) for v in p), (int(rng.uniform(2, 9)), int(rng.uniform(1, 4))),
                    rng.uniform(0, 180), 0, 360, [int(v) for v in rng.uniform(40, 150, 3)], -1, cv2.LINE_AA)
    corners = np.array([[CX + sx * n * res / 2, CY + sy * n * res / 2] for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])

    def quad(img, ps, k, pts3, colour, cam):
        px, z = project(ps, k, pts3)
        if (z < 1.0).any():
            return
        light = np.clip(colour, 0, 255)
        cv2.fillPoly(img, [np.round(px * 8).astype(np.int32)], light.tolist(), cv2.LINE_AA, 3)

    def frame(t):
        ps = pose(t)
        # Homography from texture texels to the image through the water plane.
        mat = []
        for (x, y) in ((0, 0), (1, 0), (0, 1)):
            w = corners[0] + np.array([x, y]) * res
            c = axes(ps) @ (np.array([w[0], w[1], water]) - (ps.x, ps.y, ps.z))
            mat.append(np.array([CAM.f * c[0] + CAM.width / 2 * c[2], CAM.f * c[1] + CAM.height / 2 * c[2], c[2]]))
        H = np.column_stack([mat[1] - mat[0], mat[2] - mat[0], mat[0]])
        img = cv2.warpPerspective(tex, H, (CAM.width, CAM.height), flags=cv2.INTER_AREA, borderValue=(120, 135, 145))
        items = [(np.hypot(*(b[0].mean(0) - (ps.x, ps.y))), "b", b) for b in blds]
        items += [(np.hypot(*(c - (ps.x, ps.y))) - (6 if kind == "roof" else 0), "p", (c, z, f, i))
                  for i, (c, z, f, kind) in enumerate(people)]
        boxes = {}
        for _, kind, it in sorted(items, key=lambda q: -q[0]):
            if kind == "b":
                p, top, wall, roof, _ = it
                area = 0.5 * np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1])
                q = p if area > 0 else p[::-1]
                for a, b in zip(q, np.roll(q, -1, axis=0)):
                    nrm = np.array([b[1] - a[1], a[0] - b[0]])
                    if nrm @ (np.array([ps.x, ps.y]) - a) <= 0:
                        continue
                    lum = 0.72 + 0.28 * nrm[0] / (np.linalg.norm(nrm) + 1e-9)
                    def face(s0, s1, z0, z1, a=a, e=b - a):
                        return np.array([[*(a + e * s0), z0], [*(a + e * s1), z0], [*(a + e * s1), z1], [*(a + e * s0), z1]])

                    quad(img, ps, CAM, face(0, 1, water, top), wall * lum, ps)
                    quad(img, ps, CAM, face(0, 1, water, water + 0.35), wall * lum * 0.55, ps)
                    m = int(np.linalg.norm(b - a) // 3)
                    for j in range(m):
                        z = top - 2.2
                        while z > water + 0.5:
                            quad(img, ps, CAM, face((j + .35) / m, (j + .65) / m, z, z + 1.1), np.array([60, 55, 50]), ps)
                            z -= 3.2
                quad(img, ps, CAM, np.column_stack([q, np.full(len(q), top)]), roof, ps)
                inner = q.mean(0) + (q - q.mean(0)) * 0.94
                quad(img, ps, CAM, np.column_stack([inner, np.full(len(q), top)]), roof * 0.88, ps)
            else:
                c, z, frac, i = it
                spr = sprites[i % len(sprites)]
                spr = spr[: int(spr.shape[0] * frac)]
                px, depth = project(ps, CAM, np.array([[c[0], c[1], z], [c[0], c[1], z + 1.68 * frac]]))
                h = px[0, 1] - px[1, 1]
                if depth.min() < 3 or h < 6:
                    continue
                w = h * spr.shape[1] / spr.shape[0] / math.cos(math.radians(ps.pitch)) ** 0.5
                x0, y0 = px[0, 0] - w / 2, px[1, 1]
                M = np.array([[w / spr.shape[1], 0, x0], [0, h / spr.shape[0], y0]])
                small = cv2.resize(spr, (max(2, round(w)), max(2, round(h))), interpolation=cv2.INTER_AREA)
                M = np.array([[w / small.shape[1], 0, x0], [0, h / small.shape[0], y0]])
                lay = cv2.warpAffine(small, M, (CAM.width, CAM.height), flags=cv2.INTER_LINEAR)
                a = lay[..., 3:].astype(np.float32) / 255
                img = (img * (1 - a) + lay[..., :3] * a * 0.95).astype(np.uint8)
                if 0 <= px[0, 0] < CAM.width and y0 >= 0 and px[0, 1] < CAM.height:
                    boxes[i] = [round(float(v), 1) for v in (x0, y0, x0 + w, px[0, 1])]
        img = cv2.GaussianBlur(img, (3, 3), 0.6)
        img = np.clip(img + rng.normal(0, 3.0, img.shape), 0, 255).astype(np.uint8)
        cv2.rectangle(img, (0, 0), (470, 38), (20, 20, 20), -1)
        cv2.putText(img, "SYNTHETIC FOOTAGE - SIMULATION", (10, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (240, 240, 240), 1, cv2.LINE_AA)
        return img, boxes, ps

    OUT.mkdir(exist_ok=True)
    f = world.frame
    truth, samples = {"people": [], "frames": []}, []
    yaw_bias = rng.normal(0, TRUE_NOISE.yaw * 0.7)
    with av.open(str(OUT / "synthetic_flood.mp4"), "w", options={"movflags": "faststart"}) as box:
        st = box.add_stream("libx264", rate=FPS)
        c = st.codec_context
        c.width, c.height, c.pix_fmt = CAM.width, CAM.height, "yuv420p"
        c.options = {"crf": "28", "preset": "slow"}
        for i in range(FPS * SECONDS):
            t = i / FPS
            img, boxes, ps = frame(t)
            for pk in st.encode(av.VideoFrame.from_ndarray(img, format="bgr24")):
                box.mux(pk)
            truth["frames"].append({"t": t, "boxes": boxes})
            if i % 2 == 0:
                s = TRUE_NOISE
                lat, lon = f.to_latlon(ps.x + rng.normal(0, s.xy), ps.y + rng.normal(0, s.xy))
                samples.append({
                    "t": t, "lat": round(lat, 7), "lon": round(lon, 7),
                    "alt": round(ps.z + rng.normal(0, s.z), 2),
                    "yaw": round((ps.yaw + yaw_bias + rng.normal(0, s.yaw * 0.7)) % 360, 2),
                    "pitch": round(ps.pitch + rng.normal(0, s.pitch), 2),
                    "roll": round(ps.roll + rng.normal(0, s.roll), 2)})
            if i in (60, 200, 330):
                cv2.imwrite(str(Path(sys.argv[3]) / f"f{i}.jpg"), img) if len(sys.argv) > 3 else None
        for pk in st.encode():
            box.mux(pk)
    for i, (c, z, _, kind) in enumerate(people):
        seen = sum(str(i) in map(str, fr["boxes"]) for fr in truth["frames"])
        truth["people"].append({"id": i, "x": round(float(c[0]), 2), "y": round(float(c[1]), 2),
                                "z": round(float(z), 2), "where": kind, "frames_in_view": seen})
    (OUT / "synthetic_flood.truth.json").write_text(json.dumps(truth))
    (OUT / "synthetic_flood.telemetry.json").write_text(json.dumps({
        "format": "rescuegrid-telemetry/1", "note": "Simulated flight. True pose plus Gaussian GPS/IMU noise.",
        "camera": {"hfov_deg": CAM.hfov_deg}, "recorded_hour": HOUR, "water_stage_m": round(stage, 3),
        "sigma": {"xy": 1.2, "z": 1.0, "yaw": 1.2, "pitch": 0.5, "roll": 0.5, "pixel": 3.0, "surface": 0.6},
        "samples": samples}))
    (OUT / "synthetic_flood.credits.json").write_text(json.dumps(credit[: len(people)], indent=1))
    print((OUT / "synthetic_flood.mp4").stat().st_size, truth["people"])


main()
