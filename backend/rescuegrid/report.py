"""Response report as HTML and PDF, built from the same facts."""

from __future__ import annotations

import base64
import io
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from xml.sax.saxutils import escape

import cv2
import numpy as np
from jinja2 import Environment
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .ops import EVENT_START, Operations
from .store import now_iso

WARNING = "SIMULATION. Do not use this report for real rescue decisions."


def clock(hour: float) -> str:
    return (datetime.fromisoformat(EVENT_START) + timedelta(hours=hour)).strftime("%d %b %H:%M")


def facts(ops: Operations) -> dict:
    det = ops.store.all("SELECT id, clip_id, score, status, reviewed_by, reviewed_at, incident_id, radius95, "
                        "location_source, note FROM detections ORDER BY id")
    missions = ops.store.all("SELECT * FROM missions ORDER BY id")
    incidents = ops.incidents()
    count = Counter(d["status"] for d in det)
    people = Counter()
    for i in incidents:
        people[i["status"]] += i["people"]
    return {
        "generated": now_iso(), "clock": clock(ops.hour), "hour": ops.hour, "flood": ops.flood.summary(ops.stage()),
        "peak": ops.store.get("peak_stage"), "detections": det, "counts": count, "incidents": incidents,
        "people": people, "people_total": sum(i["people"] for i in incidents),
        "missions": [_mission(m) for m in missions], "weights": ops.store.get("weights"),
        "audit": ops.store.all("SELECT * FROM audit WHERE action NOT IN ('login','clock.set') ORDER BY seq DESC LIMIT 40")[::-1],
        "audit_ok": ops.store.verify_audit(), "credits": [ops.world.attribution, ops.meteo_credit,
                    "Elevation: Copernicus DEM GLO-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018, "
                    "provided under COPERNICUS by the European Union and ESA; all rights reserved"],
    }


def _mission(m: dict) -> dict:
    p = m["plan"]
    d = {k: m[k] for k in ("id", "kind", "title", "status", "created_by", "approved_by", "approved_at", "started_by",
                           "decision_note", "elapsed", "plan_hash")}
    d["minutes"] = round(p["total_s"] / 60, 1)
    if m["kind"] == "rescue":
        d["detail"] = (f"{p['metres'] / 1000:.1f} km, {p['wet_metres'] / 1000:.1f} km through water up to {p['max_depth']:.1f} m, "
                       f"to {p['dropoff']['name']}")
    else:
        d["detail"] = f"{100 * p['coverage']:.0f} % covered, closest approach {p['min_separation'] or 0:.0f} m"
    return d


def map_png(ops: Operations, scale: int = 5) -> bytes:
    """Plan view of the flood, open incidents and mission routes."""
    w = ops.world
    g = w.ground
    shade = np.clip(1 + (np.roll(g, 1, 1) - np.roll(g, -1, 1)) * 0.06, 0.8, 1.15)
    img = np.full((*g.shape, 3), (214, 230, 236), np.float32) * shade[..., None]
    d = ops.flood.depth(ops.stage())
    a = np.clip(0.35 + d / 5, 0, 0.9)[..., None] * (d > 0)[..., None]
    img = img * (1 - a) + np.array([150, 105, 40]) * a
    img = cv2.resize(np.clip(img, 0, 255).astype(np.uint8), None, fx=scale, fy=scale, interpolation=cv2.INTER_NEAREST)
    k = scale / 30.0

    def px(pts):
        q = np.asarray(pts, float).reshape(-1, 2)
        return np.round(np.column_stack([q[:, 0], w.frame.height - q[:, 1]]) * k * 8).astype(np.int32)

    for i, p in enumerate(w.roads.pts):
        major = w.roads.speed[i] > 30 / 3.6
        if major:
            cv2.polylines(img, [px(p)], False, (150, 160, 165), 1, cv2.LINE_AA, 3)
    for m in ops.store.all("SELECT * FROM missions WHERE kind='rescue' AND status IN ('approved','active','completed')"):
        cv2.polylines(img, [px(m["plan"]["pts"])], False, (30, 90, 215), 3, cv2.LINE_AA, 3)
    for i in ops.incidents():
        c = tuple(int(v) for v in px([(i["x"], i["y"])])[0])
        done = i["status"] in ("delivered", "closed")
        cv2.circle(img, c, 9 * 8, (90, 130, 60) if done else (40, 40, 200), -1, cv2.LINE_AA, 3)
        cv2.circle(img, c, 9 * 8, (255, 255, 255), 2, cv2.LINE_AA, 3)
    cv2.putText(img, "SIMULATION", (16, 40), cv2.FONT_HERSHEY_DUPLEX, 1.0, (40, 40, 160), 2, cv2.LINE_AA)
    return cv2.imencode(".png", img)[1].tobytes()


_TEMPLATE = Environment(autoescape=True).from_string((Path(__file__).parent / "report.html.j2").read_text())


def html(ops: Operations) -> str:
    return _TEMPLATE.render(f=facts(ops), warning=WARNING, map=base64.b64encode(map_png(ops)).decode())


def pdf(ops: Operations) -> bytes:
    f = facts(ops)
    base = getSampleStyleSheet()
    ink = colors.HexColor("#14302f")
    body = ParagraphStyle("b", parent=base["BodyText"], fontSize=9, leading=12, textColor=ink)
    small = ParagraphStyle("s", parent=body, fontSize=7.5, leading=9.5)
    h1 = ParagraphStyle("h1", parent=base["Title"], alignment=0, fontSize=19, leading=23, textColor=ink, spaceAfter=2)
    h2 = ParagraphStyle("h2", parent=base["Heading2"], fontSize=12.5, textColor=ink, spaceBefore=10, spaceAfter=4)

    def table(head, rows, widths):
        cells = [[Paragraph(f"<b>{escape(str(c))}</b>", small) for c in head]]
        cells += [[Paragraph(escape(str(c)), small) for c in r] for r in rows]
        t = Table(cells, colWidths=[w * mm for w in widths], repeatRows=1)
        t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.HexColor("#cdd8d4")),
                               ("LINEBELOW", (0, 0), (-1, 0), 1, ink), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("LEFTPADDING", (0, 0), (-1, -1), 2), ("RIGHTPADDING", (0, 0), (-1, -1), 4)]))
        return t

    fl, c = f["flood"], f["counts"]
    story = [
        Paragraph("Flood response report, Vadodara scenario", h1),
        Paragraph(f"Scenario time {f['clock']} IST. Generated {f['generated']}.", body), Spacer(1, 4),
        Paragraph(f"River stage <b>{fl['stage_m']} m</b>, modelled extent <b>{fl['flooded_km2']} km\u00b2</b>. "
                  f"<b>{f['people_total']}</b> people in verified incidents, <b>{f['people'].get('delivered', 0)}</b> "
                  "delivered to a hospital in the simulation.", body), Spacer(1, 6),
        Image(io.BytesIO(map_png(ops)), 100 * mm, 110 * mm),
        Paragraph("Detections and human decisions", h2),
        Paragraph(f"{len(f['detections'])} machine detections: {c.get('confirmed', 0)} confirmed, {c.get('rejected', 0)} "
                  f"rejected, {c.get('pending', 0)} not reviewed. Unreviewed detections are not counted.", body),
        Paragraph("Incidents by priority", h2),
        table(["#", "Priority", "People", "Situation", "Depth", "Status", "Position"],
              [[i["id"], i["priority"]["score"], i["people"],
                f"{i['exposure'].replace('_', ' ')}, {i['vulnerability'] if i['vulnerability'] != 'none' else 'no special need'}",
                f"{i['depth_now']} m", i["status"].replace("_", " "), f"{i['lat']}, {i['lon']}"] for i in f["incidents"]],
              [8, 16, 14, 48, 16, 22, 46]) if f["incidents"] else Paragraph("No verified incident.", body),
        Paragraph("Missions and approvals", h2),
        table(["#", "Mission", "Status", "Planned by", "Approved by", "Min", "Detail"],
              [[m["id"], m["title"], m["status"], m["created_by"], m["approved_by"] or "not approved", m["minutes"],
                m["detail"]]
               for m in f["missions"]], [8, 38, 18, 20, 22, 12, 52]) if f["missions"] else Paragraph("No mission was planned.", body),
        Paragraph("Audit trail", h2),
        Paragraph(f"Latest {len(f['audit'])} entries. Hash chain {'intact' if f['audit_ok'] else 'BROKEN'}.", body),
        table(["Time (UTC)", "Who", "Action", "Subject"], [[a["at"], a["actor"], a["action"], a["subject"]] for a in f["audit"]],
              [44, 30, 48, 48]),
        Paragraph("Sources", h2), *[Paragraph(escape(s), small) for s in f["credits"]],
    ]

    def frame(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(colors.HexColor("#c4441c"))
        canvas.rect(0, A4[1] - 11 * mm, A4[0], 11 * mm, stroke=0, fill=1)
        canvas.setFillColor(colors.white)
        canvas.setFont("Helvetica-Bold", 10)
        canvas.drawString(18 * mm, A4[1] - 7.5 * mm, WARNING)
        canvas.setFillColor(ink)
        canvas.setFont("Helvetica", 8)
        canvas.drawRightString(A4[0] - 18 * mm, 9 * mm, f"RescueGrid, page {doc.page}")
        canvas.restoreState()

    out = io.BytesIO()
    doc = SimpleDocTemplate(out, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=18 * mm, bottomMargin=16 * mm,
                            title="RescueGrid response report (simulation)", author="RescueGrid")
    doc.build(story, onFirstPage=frame, onLaterPages=frame)
    return out.getvalue()
