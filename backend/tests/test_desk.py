"""Flood series, playback history, messages, new exercise, reserved teams and per-page CSP."""

import base64
import hashlib
import sqlite3

import pytest
from conftest import CSRF, Client
from rescuegrid.api import create_app
from test_api import SPOTS, approve, fake_detection, planned, report


def test_flood_series_agrees_with_the_model_and_follows_the_scenario(client):
    client.as_("observer")
    s = client.get("/api/flood/series").json()
    ops = client.app.state.ops
    assert all(len(s[k]) == 144 for k in ("stage_m", "flooded_km2", "roads_impassable_km", "buildings", "health"))
    now = ops.flood.summary(ops.hydro.stage(62))
    assert (s["flooded_km2"][62], s["roads_impassable_km"][62]) == (now["flooded_km2"], now["roads_impassable_km"])
    top = s["stage_m"].index(max(s["stage_m"]))
    assert 0 < s["buildings"][top] == max(s["buildings"]) < s["buildings_total"] == len(ops.world.buildings)
    client.as_("commander").post("/api/scenario", json={"peak_stage": 3})
    assert max(client.get("/api/flood/series").json()["flooded_km2"]) < max(s["flooded_km2"])


def test_history_replays_a_mission_in_scenario_time(client):
    m = planned(client)
    approve(client, m)
    client.as_("operator").post(f"/api/missions/{m['id']}/start")
    ops = client.app.state.ops
    ops.store.put("running", False)
    real = ops.planner.blocked_ahead
    for _ in range(4):
        ops.advance(30)
    ops.planner.blocked_ahead = lambda *a: "Test Road is under water"
    ops.advance(30)
    ops.planner.blocked_ahead = real
    while ops.mission(m["id"])["status"] == "active":
        ops.advance(60)
    h = client.as_("observer").get("/api/history").json()
    (t,) = h["tracks"]
    assert t["mission"] == m["id"] and t["hour"] == sorted(t["hour"]) and t["elapsed"] == sorted(t["elapsed"])
    assert t["elapsed"][0] == 0 and t["elapsed"][-1] == pytest.approx(m["plan"]["total_s"], abs=0.1)
    assert any(t["held"]) and not t["held"][-1]
    start = next(e for e in h["entries"] if e["action"] == "mission.start")
    assert start["detail"]["at_hour"] == pytest.approx(t["hour"][0], abs=0.01)


def test_messages_need_a_second_person_and_are_never_sent(client):
    client.as_("observer")
    msg = {"audience": "residents", "channel": "text", "body": "Exercise: move to the upper floor.", "x": 5650, "y": 4950, "radius": 400}
    assert client.post("/api/messages", json=msg).status_code == 403
    client.as_("commander")
    own = client.post("/api/messages", json=msg).json()["id"]
    assert client.post(f"/api/messages/{own}/decision", json={"approve": True}).status_code == 409
    client.as_("operator")
    mid = client.post("/api/messages", json=msg).json()["id"]
    assert client.post(f"/api/messages/{mid}/decision", json={"approve": True}).status_code == 403
    client.as_("commander")
    assert client.post(f"/api/messages/{mid}/decision", json={"approve": True}).json() == {"ok": True, "sent": False}
    assert client.post(f"/api/messages/{mid}/decision", json={"approve": True}).status_code == 409
    row = client.get("/api/messages").json()[0]
    assert row["status"] == "approved" and row["decided_by"] == "commander" and row["buildings"] >= row["buildings_wet"] > 0
    for bad in ({"channel": "telepathy"}, {"body": "short"}, {"body": "x" * 321}, {"radius": 9000}, {"x": -4}):
        assert client.post("/api/messages", json={**msg, **bad}).status_code == 422, bad


@pytest.mark.parametrize("sql", [
    "UPDATE messages SET status='approved'",
    "UPDATE messages SET status='approved', decided_by='operator'",
    "UPDATE messages SET status='approved', decided_by='commander', body='something else entirely'",
    "INSERT INTO messages(audience,channel,body,hour,status,created_by,created_at) VALUES('residents','text','x',1,'approved','a','t')",
])
def test_database_refuses_unapproved_messages(client, sql):
    client.as_("operator").post("/api/messages", json={"audience": "teams", "channel": "radio", "body": "Exercise: return to base."})
    with pytest.raises(sqlite3.IntegrityError):
        client.app.state.ops.store.run(sql)


def test_new_exercise_clears_the_round_but_keeps_the_log(client):
    m = planned(client)
    fake_detection(client.app.state.ops, 4700, 3300)
    approve(client, m)
    client.as_("operator").post(f"/api/missions/{m['id']}/start")
    client.app.state.ops.advance(600)
    assert client.post("/api/exercise").status_code == 403
    before = client.get("/api/audit?limit=500").json()["entries"]
    client.as_("commander")
    client.put("/api/weights", json={**client.get("/api/state").json()["weights"], "people": 9})
    client.post("/api/scenario", json={"peak_stage": 8})
    assert client.post("/api/exercise").json() == {"exercise": 2}
    assert client.get("/api/incidents").json() == client.get("/api/missions").json() == client.get("/api/detections").json() == []
    s = client.get("/api/state").json()
    assert (s["hour"], s["peak_stage"], s["running"], s["exercise"], s["weights"]["people"]) == (62, 6, False, 2, 2)
    assert all(t["state"] == "available" for t in client.get("/api/teams").json())
    assert {(t["x"], t["y"]) for t in client.get("/api/teams").json()} == {(p["x"], p["y"]) for p in client.app.state.ops.world.pois
                                                                           if p["kind"] == "fire_station"}
    log = client.get("/api/audit?limit=500").json()
    assert log["intact"] and len(log["entries"]) > len(before)
    assert client.get("/api/history").json()["entries"] == []
    planned(client)  # the next round works


def test_new_exercise_waits_for_a_running_scan(client):
    ops = client.app.state.ops
    ops._job.acquire()
    try:
        assert client.as_("commander").post("/api/exercise").status_code == 409
    finally:
        ops._job.release()


def test_reserved_teams_stay_out_of_the_plan(client):
    client.as_("operator")
    for x, y in SPOTS:
        report(client, x, y)
    everyone = {t["team"] for t in client.post("/api/plans/preview").json()["optimised"]["teams"]}
    kept = sorted(everyone)[0]
    body = {"reserve": [kept]}
    assert kept not in {t["team"] for t in client.post("/api/plans/preview", json=body).json()["optimised"]["teams"]}
    assert client.post("/api/plans/submit", json={"reserve": ["boat-9"]}).status_code == 422
    client.post("/api/plans/submit", json=body)
    assert kept not in {m["team_id"] for m in client.get("/api/missions").json()}


def test_every_page_allows_only_its_own_inline_scripts(settings):
    pages = {"index.html": "one()", "review/index.html": "two()", "404.html": "three()"}
    for name, body in pages.items():
        path = settings.static_dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"<script>{body}</script><script src=/a.js></script>")

    def digest(body):
        return base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()

    with Client(create_app(settings), headers=CSRF) as c:
        for url, own in {"/": "one()", "/review/": "two()", "/nowhere/": "three()"}.items():
            csp = c.get(url).headers["content-security-policy"]
            assert digest(own) in csp and csp.count("sha256-") == 1 and "script-src 'self'" in csp
