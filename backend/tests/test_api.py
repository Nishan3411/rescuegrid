import json
import shutil
import sqlite3
import subprocess
import sys

import pytest
from conftest import CSRF, ROOT, Client
from rescuegrid.api import create_app
from rescuegrid.store import Store

# Three places with increasing difficulty; the last one is in deep water.
SPOTS = [(4700, 3300), (5649, 4955), (3300, 3900)]


def report(c, x, y, people=2, **kw):
    r = c.post("/api/incidents", json={"x": x, "y": y, "people": people, "exposure": "in_water", **kw})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def planned(c) -> dict:
    """An operator reports people and submits plans; returns one pending mission."""
    c.as_("operator")
    for x, y in SPOTS:
        report(c, x, y)
    r = c.post("/api/plans/submit")
    assert r.status_code == 201, r.text
    return c.get("/api/missions").json()[-1]


def approve(c, m, as_role="commander", **kw):
    c.as_(as_role)
    return c.post(f"/api/missions/{m['id']}/decision", json={"approve": True, "plan_hash": m["plan_hash"], **kw})


# -- access control ----------------------------------------------------------
def test_everything_needs_a_session(client):
    assert client.get("/healthz").json()["simulation"] is True
    paths = [r.path for r in client.app.routes if getattr(r, "path", "").startswith("/api/") and "GET" in getattr(r, "methods", ())]
    assert len(paths) > 12
    for p in paths:
        url = p.replace("{cid}", "1").replace("{did}", "1").replace("{layer}", "rgb")
        assert client.get(url).status_code == 401, p


def test_roles_are_enforced_on_the_server(client):
    m = planned(client)
    body = {"approve": True, "plan_hash": m["plan_hash"]}
    client.as_("observer")
    assert client.post("/api/incidents", json={"x": 1, "y": 1, "people": 1}).status_code == 403
    assert client.post("/api/plans/submit").status_code == 403
    assert client.post(f"/api/missions/{m['id']}/start").status_code == 403
    assert client.post("/api/clock", json={"running": True}).status_code == 403
    client.as_("operator")
    assert client.post(f"/api/missions/{m['id']}/decision", json=body).status_code == 403
    assert client.put("/api/weights", json={}).status_code == 403
    client.as_("admin")
    assert client.post(f"/api/missions/{m['id']}/decision", json=body).status_code == 403
    assert client.get("/api/users").status_code == 200


def test_csrf_header_host_and_size_limits(client):
    client.as_("operator")
    assert client.post("/api/clock", json={}, headers={"X-RescueGrid": ""}).status_code == 403
    assert client.get("/healthz", headers={"Host": "evil.example"}).status_code == 400
    assert client.post("/api/route", content=b"x" * (2 << 20)).status_code == 413


def test_login_throttling_and_generic_errors(client):
    a = client.post("/api/login", json={"username": "operator", "password": "wrong-password"})
    b = client.post("/api/login", json={"username": "nobody", "password": "wrong-password"})
    assert a.status_code == b.status_code == 401 and a.json() == b.json()
    for _ in range(5):
        client.post("/api/login", json={"username": "operator", "password": "wrong-password"})
    assert client.post("/api/login", json={"username": "operator", "password": "test-password-1"}).status_code == 429


def test_disabled_user_loses_the_session(client):
    client.as_("observer")
    token = client.cookies["rescuegrid_session"]
    client.as_("admin")
    assert client.post("/api/users/observer/disable").status_code == 200
    client.cookies.clear()
    client.cookies.set("rescuegrid_session", token)
    assert client.get("/api/me").status_code == 401


# -- approval gate -------------------------------------------------------------
def test_no_mission_starts_without_approval(client):
    m = planned(client)
    for role in ("operator", "commander"):
        client.as_(role)
        r = client.post(f"/api/missions/{m['id']}/start")
        assert r.status_code == 409 and "not approved" in r.json()["detail"]
    assert client.get("/api/missions").json()[-1]["status"] == "pending"

    client.post(f"/api/missions/{m['id']}/decision", json={"approve": False, "plan_hash": m["plan_hash"], "note": "no"})
    assert client.post(f"/api/missions/{m['id']}/start").status_code == 409
    assert not [x for x in client.get("/api/audit").json()["entries"] if x["action"] == "mission.start"]


def test_author_cannot_approve_their_own_plan(client):
    client.as_("commander")
    report(client, *SPOTS[0])
    assert client.post("/api/plans/submit").status_code == 201
    m = client.get("/api/missions").json()[0]
    r = approve(client, m)
    assert r.status_code == 409 and "other than its author" in r.json()["detail"]


def test_approval_is_bound_to_the_reviewed_plan(client):
    m = planned(client)
    client.as_("commander")
    r = client.post(f"/api/missions/{m['id']}/decision", json={"approve": True, "plan_hash": "0" * 64})
    assert r.status_code == 409


@pytest.mark.parametrize("sql", [
    "UPDATE missions SET status='active'",
    "UPDATE missions SET status='completed'",
    "UPDATE missions SET status='active', approved_by='operator', approved_hash=plan_hash",  # self-approval
    "UPDATE missions SET status='active', approved_by='commander'",  # approval not tied to the plan
    "UPDATE missions SET plan='{}'",
    "INSERT INTO missions(kind,title,status,plan,plan_hash,created_by,created_at) VALUES('survey','x','active','{}','h','a','t')",
    "INSERT INTO missions(kind,title,status,plan,plan_hash,created_by,created_at) VALUES('survey','x','approved','{}','h','a','t')",
])
def test_database_refuses_to_bypass_the_gate(client, sql):
    """Even code that skips the service layer cannot start an unapproved mission."""
    planned(client)
    with pytest.raises(sqlite3.IntegrityError):
        client.app.state.ops.store.run(sql)


def test_database_refuses_unverified_shortcuts_and_audit_edits(client):
    planned(client)
    db = client.app.state.ops.store
    with pytest.raises(sqlite3.IntegrityError):
        db.run("INSERT INTO detections(clip_id,track,score,mean_score,sightings,t_first,t_last,t_best,box,trail,location_source,crop,"
               "status,reviewed_by) VALUES(1,1,.9,.9,3,0,1,1,'[]','[]','none',x'00','confirmed','x')")
    for sql in ("UPDATE audit SET actor='x'", "DELETE FROM audit"):
        with pytest.raises(sqlite3.IntegrityError):
            db.run(sql)
    assert db.verify_audit()
    db.db.executescript("DROP TRIGGER audit_no_update; UPDATE audit SET actor='mallory' WHERE seq=2;")
    assert not db.verify_audit()


def test_start_is_refused_when_the_flood_has_overtaken_the_route(client):
    client.as_("operator")
    client.post("/api/clock", json={"hour": 40})
    ops = client.app.state.ops
    # A truck route that is open now and gets cut near the crest.
    stage_now, crest = ops.planning_stage(), ops.hydro.stages.max()

    def truck_time(stage, p):
        return ops.planner.travel("vehicle", round(stage * 20) / 20, (4242.8, 2949.4), (p["x"], p["y"]))

    target = next(p for p in ops.world.pois if truck_time(stage_now, p) < 1e9 and truck_time(crest, p) > 1e9)
    ops.store.run("DELETE FROM teams WHERE id <> 'truck-1'")
    report(client, target["x"], target["y"], 3)
    assert client.post("/api/plans/submit").status_code == 201
    m = client.get("/api/missions").json()[0]
    assert approve(client, m).status_code == 200
    client.as_("operator").post("/api/clock", json={"hour": 68})
    r = client.post(f"/api/missions/{m['id']}/start")
    assert r.status_code == 409 and "no longer usable" in r.json()["detail"]


def test_mission_holds_when_water_rises_and_abort_reopens_incidents(client):
    m = planned(client)
    assert approve(client, m).status_code == 200
    client.as_("operator")
    assert client.post(f"/api/missions/{m['id']}/start").status_code == 200
    ops = client.app.state.ops
    ops.store.put("running", False)
    real = ops.planner.blocked_ahead
    ops.planner.blocked_ahead = lambda *a: "Test Road is under 1.0 m of water"
    before = ops.mission(m["id"])["elapsed"]
    events = ops.advance(60)
    assert any("holding" in e.get("text", "") for e in events)
    assert ops.mission(m["id"])["elapsed"] == before
    ops.planner.blocked_ahead = real
    assert client.post("/api/clock", json={"hour": 10}).status_code == 409  # no time travel under way
    assert client.post(f"/api/missions/{m['id']}/stop", json={"note": "water"}).status_code == 200
    stops = {s["incident"] for s in m["plan"]["stops"]}
    assert all(i["status"] == "open" for i in client.get("/api/incidents").json() if i["id"] in stops)


# -- behaviour --------------------------------------------------------------------
def test_weights_change_the_ranking_and_only_the_commander_sets_them(client):
    client.as_("operator")
    many = report(client, 4700, 3300, 30, exposure="on_ground")
    sick = report(client, 4705, 3305, 1, exposure="on_ground", vulnerability="medical")
    client.as_("commander")
    w = client.get("/api/state").json()["weights"]
    zero = dict.fromkeys(w, 0.0)
    assert client.put("/api/weights", json={**zero, "people": 5}).status_code == 200
    assert client.get("/api/incidents").json()[0]["id"] == many
    client.put("/api/weights", json={**zero, "vulnerability": 5})
    assert client.get("/api/incidents").json()[0]["id"] == sick
    assert client.put("/api/weights", json=zero).status_code == 422


def test_route_endpoint_compares_algorithms(client):
    client.as_("observer")
    r = client.post("/api/route", json={"x1": 4242, "y1": 2949, "x2": 4600, "y2": 3300, "mode": "vehicle", "stage": 0}).json()
    assert r["seconds"] == r["dijkstra"]["seconds"]
    assert r["expanded"] <= r["dijkstra"]["expanded"]
    assert client.post("/api/route", json={"x1": -5, "y1": 0, "x2": 1, "y2": 1, "mode": "boat"}).status_code == 422


def test_preview_reports_both_methods_without_saving(client):
    client.as_("operator")
    for x, y in SPOTS:
        report(client, x, y)
    p = client.post("/api/plans/preview").json()
    assert p["optimised"]["value"] >= p["greedy"]["value"]
    assert client.get("/api/missions").json() == []


def test_survey_goes_through_the_same_gate(client):
    client.as_("operator")
    body = {"x": 5300, "y": 4700, "width": 500, "height": 400, "base_x": 5200, "base_y": 4600, "drones": 2, "seed": 3}
    mid = client.post("/api/surveys", json=body).json()["mission"]
    assert client.post(f"/api/missions/{mid}/start").status_code == 409
    m = client.get("/api/missions").json()[0]
    assert m["plan"]["coverage"] > 0.98 and approve(client, m).status_code == 200
    assert client.as_("operator").post(f"/api/missions/{mid}/start").status_code == 200
    assert client.post("/api/surveys", json={**body, "x": 5900}).status_code == 422


def test_upload_validation(client):
    client.as_("operator")
    bad = client.post("/api/clips", data={"title": "x"}, files={"video": ("a.exe", b"MZ", "video/mp4")})
    assert bad.status_code == 415
    junk = client.post("/api/clips", data={"title": "x"}, files={"video": ("../../a.mp4", b"\0" * 3000, "video/mp4")})
    assert junk.status_code == 422
    good = (ROOT / "samples/chitravati_rescue.mp4").read_bytes()
    tel = client.post("/api/clips", data={"title": "x"},
                      files={"video": ("a.mp4", good, "video/mp4"), "telemetry": ("t.json", b"[1,", "application/json")})
    assert tel.status_code == 422
    assert not list((client.app.state.ops.cfg.data_dir / "uploads").iterdir())
    ok = client.post("/api/clips", data={"title": "ok"}, files={"video": ("a.mp4", good, "video/mp4")})
    assert ok.status_code == 201


def fake_detection(ops, x=None, y=None):
    return ops.store.run(
        "INSERT INTO detections(clip_id,track,score,mean_score,sightings,t_first,t_last,t_best,box,trail,x,y,radius95,location_source,crop)"
        " VALUES(1,1,.8,.7,5,0,3,1,'[1,2,3,4]','[]',?,?,?,?,x'00')", (x, y, 4.0 if x else None, "projected" if x else "none"))


def test_detections_count_only_after_a_human_decision(client):
    ops = client.app.state.ops
    a, b, c = fake_detection(ops, 4700, 3300), fake_detection(ops, 4702, 3301), fake_detection(ops)
    client.as_("operator")
    assert client.get("/api/incidents").json() == []
    assert client.post("/api/plans/preview").status_code == 409  # pending detections are not plannable
    inc = client.post(f"/api/detections/{a}/review", json={"decision": "confirm", "people": 2}).json()["incident"]
    assert client.post(f"/api/detections/{a}/review", json={"decision": "reject"}).status_code == 409
    client.post(f"/api/detections/{b}/review", json={"decision": "confirm", "join": inc, "same_people": True})
    assert client.get("/api/incidents").json()[0]["people"] == 2
    # Footage without telemetry has no position until a person provides one.
    assert client.post(f"/api/detections/{c}/review", json={"decision": "confirm"}).status_code == 422
    r = client.post(f"/api/detections/{c}/review", json={"decision": "confirm", "x": 4600, "y": 3000})
    assert r.status_code == 200
    d = {x["id"]: x for x in client.get("/api/detections").json()}
    assert d[c]["location_source"] == "operator" and d[c]["reviewed_by"] == "operator"


def test_reports_escape_notes_and_carry_the_warning(client):
    client.as_("operator")
    ops = client.app.state.ops
    did = fake_detection(ops, 4700, 3300)
    client.post(f"/api/detections/{did}/review", json={"decision": "confirm", "note": "<script>alert(1)</script>"})
    page = client.get("/api/report.html").text
    assert "SIMULATION. Do not use this report for real rescue decisions." in page
    assert "<script>alert" not in page and "&lt;script&gt;" in page
    pdf = client.get("/api/report.pdf")
    assert pdf.content.startswith(b"%PDF-") and len(pdf.content) > 20_000


def test_websocket_requires_a_session_and_streams(client):
    from starlette.websockets import WebSocketDisconnect

    client.cookies.clear()
    with pytest.raises(WebSocketDisconnect), client.websocket_connect("/ws"):
        pass
    client.as_("observer")
    with pytest.raises(WebSocketDisconnect), client.websocket_connect("/ws", headers={"origin": "http://evil.example"}):
        pass
    with client.websocket_connect("/ws") as ws:
        for _ in range(10):
            msg = ws.receive_json()
            if msg["type"] == "tick":
                break
        assert msg["type"] == "tick" and len(msg["teams"]) == 5


def test_state_survives_a_restart(settings):
    with Client(create_app(settings), headers=CSRF) as c:
        m = planned(c)
        approve(c, m)
        c.post(f"/api/missions/{m['id']}/start")
        c.app.state.ops.advance(120)
        before = c.app.state.ops.mission(m["id"])
        audits = len(c.get("/api/audit").json()["entries"])
    with Client(create_app(settings), headers=CSRF) as c:
        c.as_("observer")
        after = next(x for x in c.get("/api/missions").json() if x["id"] == m["id"])
        assert after["status"] == "active" and after["elapsed"] >= before["elapsed"] > 0
        assert after["plan_hash"] == before["plan_hash"]
        log = c.get("/api/audit").json()
        assert log["intact"] and len(log["entries"]) >= audits


def test_backup_taken_while_running_restores_elsewhere(settings, tmp_path):
    script, saved, moved = ROOT / "scripts/backup.py", tmp_path / "backup", tmp_path / "elsewhere"
    with Client(create_app(settings), headers=CSRF) as c:
        c.as_("operator")
        clip = (ROOT / "samples/chitravati_rescue.mp4").read_bytes()
        cid = c.post("/api/clips", data={"title": "kept"}, files={"video": ("a.mp4", clip, "video/mp4")}).json()["id"]
        subprocess.run([sys.executable, script, "save", settings.data_dir, saved], check=True)
        c.post("/api/incidents", json={"x": 4700, "y": 3300, "people": 2})  # after the backup
    subprocess.run([sys.executable, script, "restore", saved, moved], check=True)
    assert subprocess.run([sys.executable, script, "restore", saved, moved]).returncode == 1  # never overwrites
    shutil.rmtree(settings.data_dir)
    settings.data_dir = moved
    with Client(create_app(settings), headers=CSRF) as c:
        c.as_("operator")
        assert c.get(f"/api/clips/{cid}/video").content == clip
        assert c.get("/api/incidents").json() == [] and c.get("/api/audit").json()["intact"]


def test_large_or_unsized_bodies_need_a_session(client):
    client.cookies.clear()
    big = b"\0" * (2 << 20)
    assert client.post("/api/clips", data={"title": "x"}, files={"video": ("a.mp4", big, "video/mp4")}).status_code == 401
    client.as_("operator")
    assert client.post("/api/clips", content=iter([b"abc"])).status_code == 411
    assert client.post("/api/incidents", content=big).status_code == 413


def test_newer_database_is_refused(tmp_path):
    s = Store(tmp_path / "a.db")
    s.db.execute("PRAGMA user_version=99")
    s.close()
    with pytest.raises(RuntimeError, match="newer"):
        Store(tmp_path / "a.db")


def test_credentials_are_generated_once(settings, capsys):
    settings.demo_password = ""
    with Client(create_app(settings), headers=CSRF) as c:
        path = settings.data_dir / "initial-credentials.txt"
        assert path.stat().st_mode & 0o777 == 0o600
        creds = dict(line.split(": ") for line in path.read_text().splitlines())
        assert len(set(creds.values())) == 4
        assert c.post("/api/login", json={"username": "admin", "password": creds["admin"]}).status_code == 200
        raw = (settings.data_dir / "rescuegrid.db").read_bytes() + (settings.data_dir / "rescuegrid.db-wal").read_bytes()
        assert creds["admin"].encode() not in raw
    capsys.readouterr()
    with Client(create_app(settings), headers=CSRF):
        assert "Demo accounts" not in capsys.readouterr().out
    json.dumps(creds)
