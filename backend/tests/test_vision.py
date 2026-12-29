import json
import math

import cv2
import numpy as np
import pytest
from conftest import ROOT
from rescuegrid.vision.camera import (
    CHI2_95_2DOF,
    Intrinsics,
    Pose,
    PoseSigma,
    Surface,
    Telemetry,
    TelemetryError,
    geolocate,
    pixel_ray,
    project,
)
from rescuegrid.vision.detector import ModelMissing, PersonDetector, nms, tiles
from rescuegrid.vision.pipeline import FootageError, load_telemetry, process, video_info
from rescuegrid.vision.tracker import GroundTracker, Observation, PixelTracker, merge_duplicates
from scipy.optimize import linear_sum_assignment

K = Intrinsics(1920, 1080, 60)
FLAT = Surface(np.zeros((600, 600)), -300, -300, 1.0)


def test_camera_axes_have_the_documented_signs():
    north = Pose(0, 0, 50, yaw=0, pitch=-45)
    px, _ = project(north, K, np.array([[0, 50, 0], [10, 50, 0], [0, 60, 0]]))
    assert px[0] == pytest.approx((960, 540))
    assert px[1][0] > 960  # east is to the right when looking north
    assert px[2][1] < 540  # farther away is higher in the image
    rolled, _ = project(Pose(0, 0, 50, 0, -45, roll=10), K, np.array([[10, 50, 0]]))
    assert rolled[0][1] < px[1][1]  # clockwise camera roll lifts the right side of the scene


def test_projection_and_geolocation_are_inverse():
    rng = np.random.default_rng(0)
    for _ in range(100):
        p = Pose(*rng.uniform(-50, 50, 2), rng.uniform(20, 80), rng.uniform(0, 360), rng.uniform(-85, -30), rng.uniform(-10, 10))
        u, v = rng.uniform(100, 1800), rng.uniform(300, 1000)
        if pixel_ray(p, K, u, v)[2] > -0.2:
            continue
        fix = geolocate(p, K, u, v, FLAT)
        if fix is None:
            continue
        back, _ = project(p, K, np.array([[fix.x, fix.y, fix.z]]))
        assert back[0] == pytest.approx((u, v), abs=0.5)


def test_ray_hits_the_roof_before_the_ground_behind_it():
    z = np.zeros((200, 200))
    z[100:120, 90:110] = 10
    s = Surface(z, -100, -100, 1.0)
    p = Pose(0, -30, 40, 0, -45)
    fix = geolocate(p, K, 960, 540, s)
    assert fix.z == pytest.approx(10, abs=0.1) and fix.y == pytest.approx(0, abs=1)
    assert geolocate(p, K, 960, 540, FLAT).y == pytest.approx(10, abs=0.5)
    assert geolocate(Pose(0, 0, 40, 0, 10), K, 960, 540, FLAT) is None  # above the horizon


@pytest.mark.parametrize("pose", [Pose(0, 0, 30, 30, -40), Pose(0, 0, 60, 200, -70), Pose(0, 0, 45, 90, -89)])
def test_uncertainty_radius_covers_simulated_errors(pose):
    """Monte Carlo: about 95 % of perturbed fixes fall in the predicted ellipse."""
    s, rng = PoseSigma(), np.random.default_rng(1)
    u, v = 1200.0, 700.0
    ref = geolocate(pose, K, u, v, FLAT, s)
    inv, inside, in_radius, n = np.linalg.inv(ref.cov), 0, 0, 3000
    for _ in range(n):
        q = Pose(pose.x + rng.normal(0, s.xy), pose.y + rng.normal(0, s.xy),
                 pose.z + rng.normal(0, math.hypot(s.z, s.surface)), pose.yaw + rng.normal(0, s.yaw),
                 pose.pitch + rng.normal(0, s.pitch), pose.roll + rng.normal(0, s.roll))
        d = pixel_ray(q, K, u + rng.normal(0, s.pixel), v + rng.normal(0, s.pixel))
        e = np.array([q.x - d[0] * q.z / d[2] - ref.x, q.y - d[1] * q.z / d[2] - ref.y])
        inside += e @ inv @ e <= CHI2_95_2DOF
        in_radius += np.hypot(*e) <= ref.radius95
    assert 0.93 <= inside / n <= 0.97
    assert in_radius / n >= 0.95


def test_telemetry_interpolates_heading_across_north():
    t = Telemetry([0, 1], [Pose(0, 0, 10, 350, -40), Pose(10, 0, 10, 10, -40)], PoseSigma(), K)
    assert t.at(0.5).yaw == pytest.approx(0) and t.at(0.5).x == 5
    assert t.at(1.9).x == 10 and t.at(3.0) is None


def test_bad_telemetry_is_rejected(world):
    good = json.loads((ROOT / "samples/synthetic_flood.telemetry.json").read_text())
    s0 = good["samples"][:2]
    for bad in ({}, {**good, "samples": []}, {**good, "camera": {"hfov_deg": 400}},
                {**good, "samples": [{**s0[0], "lat": 51.5}, s0[1]]}, {**good, "samples": [s0[1], s0[0]]},
                {**good, "samples": [{**s0[0], "alt": float("nan")}, s0[1]]}, {**good, "sigma": {"xy": -1}}):
        with pytest.raises(TelemetryError):
            Telemetry.from_json(bad, world.frame, 1920, 1080)


def test_nms_and_tiles():
    b = np.array([[0, 0, 10, 20], [1, 1, 11, 21], [50, 50, 60, 70], [0, 0, 10, 9]], float)
    assert nms(b, np.array([0.9, 0.8, 0.7, 0.6]), 0.5).tolist() == [0, 2]
    cover = np.zeros((1080, 1920), bool)
    for x1, y1, x2, y2 in tiles(1920, 1080, 640):
        cover[y1:y2, x1:x2] = True
    assert cover.all()
    assert tiles(300, 200, 640) == [(0, 0, 300, 200)]


def obs(frame, x, y, score=0.8):
    fix = geolocate(Pose(x, y - 30, 30, 0, -45), K, 960, 540, FLAT)
    return Observation(frame, frame / 2, (0, 0, 20, 40), score, fix)


def test_ground_tracker_reidentifies_a_person_after_a_gap():
    tr = GroundTracker()
    for f in range(4):
        tr.update([obs(f, 0.3 * f, 0), obs(f, 15, 0)])
    tr.update([obs(60, 0.5, 0.4)])  # 28 s later, second flight leg
    assert len(tr.tracks) == 2
    assert [len(t.obs) for t in tr.tracks] == [5, 4]


def test_people_seen_together_are_never_merged():
    tr = GroundTracker(min_gate=0.1, max_gate=0.2)
    for f in range(3):
        tr.update([obs(f, 0, 0), obs(f, 1.0, 0)])
    assert len(merge_duplicates(tr.tracks, gate=5)) == 2


def test_pixel_tracker_follows_motion_and_drops_after_a_gap():
    tr = PixelTracker()

    def box(f, x):
        return Observation(f, f / 2, (x, 100, x + 30, 160), 0.8)

    for f in range(5):
        tr.update([box(f, 100 + 20 * f), box(f, 600 - 20 * f)])
    assert len(tr.tracks) == 2 and all(len(t.obs) == 5 for t in tr.tracks)
    tr.update([box(20, 200)])
    assert len(tr.tracks) == 3


def test_missing_or_altered_model_is_refused(tmp_path):
    with pytest.raises(ModelMissing, match="fetch_model"):
        PersonDetector(tmp_path)
    (tmp_path / "yolox_s.onnx").write_bytes(b"not a model")
    with pytest.raises(ModelMissing, match="SHA-256"):
        PersonDetector(tmp_path)


def test_non_video_is_rejected(tmp_path):
    p = tmp_path / "x.mp4"
    p.write_bytes(b"\x00" * 5000)
    with pytest.raises(FootageError):
        video_info(p)


def test_detector_ignores_an_empty_scene():
    det = PersonDetector(ROOT / "models")
    assert len(det.detect(np.full((720, 1280, 3), 120, np.uint8), tile=640)) == 0


def test_full_pipeline_on_the_synthetic_flight(world, flood):
    """Real detector, real tracker, known truth: find people, once, in the right place."""
    clip = ROOT / "samples/synthetic_flood.mp4"
    tel, raw = load_telemetry(ROOT / "samples/synthetic_flood.telemetry.json", world, clip)
    truth = [p for p in json.loads((ROOT / "samples/synthetic_flood.truth.json").read_text())["people"] if p["frames_in_view"] >= 10]
    seen = []
    r = process(clip, PersonDetector(ROOT / "models"), world, flood, raw["water_stage_m"], tel, progress=seen.append)
    assert seen == sorted(seen) and r.frames >= 90
    d = np.array([[math.dist((c.x, c.y), (p["x"], p["y"])) for p in truth] for c in r.candidates])
    pairs = [(i, j) for i, j in zip(*linear_sum_assignment(np.minimum(d, 50))) if d[i, j] < 8]
    assert len(pairs) >= 9  # of 10 people
    assert len(r.candidates) - len(pairs) <= 3  # extra candidates for the human to reject
    assert np.median([d[i, j] for i, j in pairs]) < 2.0
    assert np.mean([d[i, j] <= r.candidates[i].radius95 for i, j in pairs]) >= 0.9
    for c in r.candidates:
        assert cv2.imdecode(np.frombuffer(c.crop, np.uint8), cv2.IMREAD_COLOR).shape == (240, 240, 3)
