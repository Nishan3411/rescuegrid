"use client";
import { useEffect, useMemo, useState } from "react";
import { send } from "@/lib/api";
import { pickId, useApp } from "@/lib/context";
import { EXPOSURES, FACTORS, NEEDS, exposure, missionLine, need } from "@/lib/domain";
import { clock, gridRef, plural } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { sentence, hourOf } from "@/lib/replay";
import { useApi } from "@/lib/useApi";
import type { History, Incident } from "@/lib/types";
import { Bars } from "../charts";
import { Icon } from "../icons";
import { Empty, Facts, Note, Page, Section, Side, Status, csv, statusName } from "../ui";

export function ReportForm({ onDone }: { onDone: () => void }) {
  const { pick, act, setLayers, world } = useApp(), [at, setAt] = useState<[number, number] | null>(null), [hidden, setHidden] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (await act(() => send("POST", "/api/incidents", { x: at![0], y: at![1], people: Number(f.get("people")), exposure: f.get("exposure"), vulnerability: f.get("need"), note: f.get("note") }), "Incident added")) { setLayers({ points: [] }); onDone(); }
  }
  const choose = async () => { setHidden(true); const p = await pick("Click where the people are"); setHidden(false); if (p) { setAt(p); setLayers({ points: [{ x: p[0], y: p[1], label: "Report" }] }); } };
  const manual = (v: string) => { const m = /^([A-F])([1-7])-?(\d)(\d)$/i.exec(v.trim()); if (m) setAt([(m[1]!.toUpperCase().charCodeAt(0) - 65) * 1000 + Number(m[3]) * 100 + 50, world.height - ((Number(m[2]) - 1) * 1000 + Number(m[4]) * 100 + 50)]); };
  return (
    <div hidden={hidden}><form onSubmit={submit} className="stack">
      <div className="two"><label className="field"><span>Grid square</span><input placeholder="for example F2-61" value={at ? gridRef(at[0], at[1], world.height) : undefined} onChange={(e) => manual(e.target.value)} readOnly={!!at} required /></label>
        <div className="field"><span>or on the map</span><button type="button" className="btn" onClick={() => void choose()}>{at ? "Move" : "Choose a place"}</button></div></div>
      <div className="two"><label className="field"><span>People</span><input name="people" type="number" min={1} max={200} defaultValue={1} required /></label><label className="field"><span>Where they are</span><select name="exposure">{EXPOSURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label></div>
      <label className="field"><span>Special need</span><select name="need">{NEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="field"><span>Note</span><input name="note" maxLength={500} /></label>
      <p className="btns"><button type="button" className="btn" onClick={onDone}>Cancel</button><button className="btn go" disabled={!at}>Add incident</button></p>
    </form></div>
  );
}

function Details({ i, onClose }: { i: Incident; onClose: () => void }) {
  const { world, can, act, ask, go, focus, detections, missions } = useApp(), { data: h } = useApi<History>("/api/history", i.status);
  const mine = missions.filter((m) => m.plan.kind === "rescue" && m.plan.stops.some((s) => s.incident === i.id)), found = detections.filter((d) => d.incident_id === i.id);
  const log = (h?.entries ?? []).filter((e) => e.subject === `incident ${i.id}` || (e.action === "detection.confirm" && e.detail.incident === i.id) || (e.action.startsWith("mission") && mine.some((m) => e.subject === `mission ${m.id}`)));
  const close = async () => { if (await ask({ title: `Close incident ${i.id} without a rescue?`, text: "It leaves the queue for good. Do this when the report turned out to be wrong or the people are already safe.", yes: "Close incident", danger: true })) { if (await act(() => send("POST", `/api/incidents/${i.id}/close`, { note: "closed by operator" }), `Incident ${i.id} closed`)) onClose(); } };
  return (
    <Side title={`Incident ${i.id}`} onClose={onClose}><div className="stack wide">
      <div className="btns" style={{ alignItems: "center" }}><Status value={i.status} /><button className="btn small" onClick={() => { onClose(); go("/priority/", `incident-${i.id}`); setTimeout(() => focus(i.x, i.y, 500), 300); }}>Show on the map</button></div>
      <Facts items={[["People", i.people], ["Priority", i.priority.score], ["Grid square", gridRef(i.x, i.y, world.height)], ["Water now", `${i.depth_now.toFixed(1)} m`], ["In 3 hours", `${i.depth_later.toFixed(1)} m`], ["Reachable by", i.vehicle_reachable ? "truck, boat" : "boat only"]]} />
      <p>{exposure(i.exposure)}. {i.vulnerability === "none" ? "No special need reported." : `${need(i.vulnerability)}.`} First seen {clock(world.start, i.first_seen_hour).day} {clock(world.start, i.first_seen_hour).time}, from {i.source}. {i.note && <>Note: {i.note}</>}</p>
      <p className="num small soft">{i.lat.toFixed(5)}, {i.lon.toFixed(5)}{i.radius95 ? `, within ${i.radius95.toFixed(0)} m (95 %)` : ""}</p>
      {found.length > 0 && <ul className="proof" aria-label="Pictures">{found.map((d) => <li key={d.id}><button onClick={() => { onClose(); go("/feeds/", `detection-${d.id}`); }}><img src={`/api/detections/${d.id}/crop.jpg`} width={120} height={120} alt={`Candidate ${d.id}, confirmed by ${d.reviewed_by}`} /></button></li>)}</ul>}
      <div><h3 className="mini">Why this priority</h3><Bars items={Object.entries(i.priority.contributions).sort((a, b) => b[1] - a[1]).map(([k, v]) => [FACTORS[k] ?? k, v, v.toFixed(1)])} /></div>
      <div><h3 className="mini">What happened</h3>{!log.length && <p className="soft small">Nothing recorded yet.</p>}<ol className="story">{log.map((e) => <li key={e.seq}><span className="num">{hourOf(e) === null ? "" : clock(world.start, hourOf(e)!).time}</span><span>{sentence(e)}<small>{e.actor}</small></span></li>)}</ol></div>
      {i.status === "open" && can("verify") && <button className="btn danger" onClick={() => void close()}>Close without a rescue</button>}
    </div></Side>
  );
}

const STATES = ["open", "assigned", "on_board", "delivered", "closed"] as const;
type Key = "id" | "score" | "people" | "first" | "depth" | "status";

export function Registry() {
  const { incidents, world, can, selected, select, setLayers, focus, frame, missions } = useApp(), [prefs, setPrefs] = usePrefs(), [adding, setAdding] = useState(false);
  const [q, setQ] = useState(""), [status, setStatus] = useState(""), [kind, setKind] = useState(""), [sort, setSort] = useState<[Key, 1 | -1]>(["score", -1]), current = incidents.find((i) => i.id === pickId(selected, "incident"));
  const query = new URLSearchParams({ ...(q && { q }), ...(status && { status }), ...(kind && { kind }), sort: sort.join(",") }).toString();
  const load = (s: string) => { const p = new URLSearchParams(s), [k, d] = (p.get("sort") ?? "score,-1").split(","); setQ(p.get("q") ?? ""); setStatus(p.get("status") ?? ""); setKind(p.get("kind") ?? ""); setSort([k as Key, Number(d) as 1 | -1]); };
  useEffect(() => { setLayers({ routes: missions.filter((m) => m.status === "active").flatMap(missionLine) }); }, [missions, setLayers]);
  useEffect(() => { if (!pickId(selected, "incident")) frame(incidents.filter((i) => i.status === "open" || i.status === "assigned").map((i) => [i.x, i.y])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    const val: Record<Key, (i: Incident) => number> = { id: (i) => i.id, score: (i) => i.priority.score, people: (i) => i.people, first: (i) => i.first_seen_hour, depth: (i) => i.depth_now, status: (i) => STATES.indexOf(i.status) };
    return incidents.filter((i) => (!status || i.status === status) && (!kind || i.exposure === kind || i.vulnerability === kind) && (!q || `${i.id} ${gridRef(i.x, i.y, world.height)} ${i.note} ${i.source}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => (val[sort[0]](a) - val[sort[0]](b)) * sort[1] || a.id - b.id);
  }, [incidents, status, kind, q, sort, world.height]);
  const head = (k: Key, l: string, n = false) => <th className={n ? "n" : ""} aria-sort={sort[0] === k ? (sort[1] > 0 ? "ascending" : "descending") : "none"}><button className="sort" onClick={() => setSort([k, sort[0] === k ? (-sort[1] as 1 | -1) : k === "id" || k === "first" || k === "status" ? 1 : -1])}>{l}{sort[0] === k && <span aria-hidden="true">{sort[1] > 0 ? "↑" : "↓"}</span>}</button></th>;
  const save = () => { const name = `${status ? statusName(status) : "All"}${kind ? `, ${(exposure(kind) === kind ? need(kind) : exposure(kind)).toLowerCase()}` : ""}${q ? `, “${q}”` : ""}`; setPrefs({ views: [...prefs.views.filter((v) => v.name !== name), { name, query }].slice(-8) }); };
  const total = list.reduce((n, i) => n + i.people, 0);
  return (
    <Page title="Survivor registry" about={incidents.length ? `${plural(incidents.reduce((n, i) => n + (i.status === "closed" ? 0 : i.people), 0), "person", "people")} in ${plural(incidents.filter((i) => i.status !== "closed").length, "incident")}, all confirmed by a person.` : "Everyone a person has confirmed, and where they are now."}
      end={<><button className="btn" disabled={!list.length} onClick={() => csv("rescuegrid-registry-SIMULATION.csv", ["incident", "status", "people", "priority", "grid", "lat", "lon", "where", "need", "water_now_m", "first_seen", "source", "note"], list.map((i) => [i.id, i.status, i.people, i.priority.score, gridRef(i.x, i.y, world.height), i.lat, i.lon, exposure(i.exposure), need(i.vulnerability), i.depth_now, `${clock(world.start, i.first_seen_hour).day} ${clock(world.start, i.first_seen_hour).time}`, i.source, i.note]))}><Icon name="download" size={16} />CSV</button>{can("verify") && <button className="btn go" onClick={() => setAdding(true)}>Add a phone report</button>}</>}>
      <div className="filters"><label className="field"><span className="sr">Search</span><input type="search" value={q} placeholder="Number or square" onChange={(e) => setQ(e.target.value)} /></label>
        <label className="field"><span className="sr">Status</span><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{STATES.map((s) => <option key={s} value={s}>{statusName(s)}</option>)}</select></label>
        <label className="field"><span className="sr">Where or need</span><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Anywhere, any need</option>{EXPOSURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}{NEEDS.slice(1).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <button className="btn" onClick={save} disabled={!q && !status && !kind}>Save this view</button></div>
      {prefs.views.length > 0 && <ul className="saved" aria-label="Saved views">{prefs.views.map((v) => <li key={v.name}><button aria-pressed={v.query === query} onClick={() => load(v.query)}>{v.name}</button><button aria-label={`Delete the view ${v.name}`} onClick={() => setPrefs({ views: prefs.views.filter((x) => x !== v) })}><Icon name="close" size={13} /></button></li>)}</ul>}
      {!incidents.length ? <Empty title="Nobody is registered yet">People appear here after an operator confirms a candidate or adds a phone report.</Empty> : !list.length ? <Empty title="Nothing matches" action={<button className="btn" onClick={() => load("")}>Clear the filters</button>} /> :
        <div className="scroll" tabIndex={0} role="group" aria-label="Incidents table"><table className="tbl hoverable"><thead><tr>{head("id", "Incident")}{head("status", "Status")}{head("score", "Priority", true)}{head("people", "People", true)}<th>Where</th>{head("depth", "Water", true)}{head("first", "First seen", true)}</tr></thead>
          <tbody>{list.map((i) => <tr key={i.id} data-on={current?.id === i.id || undefined}><th scope="row"><button className="link" onClick={() => { select(`incident-${i.id}`); focus(i.x, i.y, 600); }}>{i.id}</button></th><td><Status value={i.status} /></td><td className="n">{i.priority.score.toFixed(0)}</td><td className="n">{i.people}</td>
            <td>{gridRef(i.x, i.y, world.height)}<small>{exposure(i.exposure)}{i.vulnerability !== "none" && `, ${need(i.vulnerability).toLowerCase()}`}</small></td><td className="n">{i.depth_now.toFixed(1)} m</td><td className="n">{clock(world.start, i.first_seen_hour).time}</td></tr>)}</tbody>
          <tfoot><tr><th colSpan={3} scope="row">{plural(list.length, "incident")}</th><td className="n">{total}</td><td colSpan={3} /></tr></tfoot></table></div>}
      {current && <Details i={current} onClose={() => select(null)} />}
      {adding && <Section title="New phone report"><ReportForm onDone={() => setAdding(false)} /></Section>}
      {can("verify") || <Note>Your role can look at the registry but not add to it.</Note>}
    </Page>
  );
}
