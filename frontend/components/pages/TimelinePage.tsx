"use client";
import { useMemo, useState } from "react";
import { useApp } from "@/lib/context";
import { clock, minutes } from "@/lib/format";
import { hourOf, sentence, topic } from "@/lib/replay";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, History } from "@/lib/types";
import { Icon } from "../icons";
import { Empty, Note, Page, Section, csv } from "../ui";

const TOPICS = ["Missions", "People", "Search", "Messages", "System"];

export function TimelinePage() {
  const { missions, world, state, go, detections, incidents, messages } = useApp(), { data: h, error } = useApi<History>("/api/history", `${missions.length}${missions.map((m) => m.status)}${detections.length}${incidents.length}${messages.length}`);
  const [off, setOff] = useState<string[]>(["System"]), [zoom, setZoom] = useState(1);
  const rows = useMemo(() => (h?.tracks ?? []).map((t) => ({ t, m: missions.find((m) => m.id === t.mission) })).filter((r) => r.m && r.t.hour.length).sort((a, b) => a.t.hour[0]! - b.t.hour[0]!), [h, missions]);
  const log = (h?.entries ?? []).filter((e) => !off.includes(topic(e.action))), starts = rows.map((r) => r.t.hour[0]!), events = (h?.entries ?? []).filter((e) => hourOf(e) !== null && /incident\.on_board|incident\.report|detection\.confirm/.test(e.action));
  const from = Math.floor((starts.length ? Math.min(...starts) : state.hour - 0.5) * 6 - 0.5) / 6, to = Math.max(from + 0.5, Math.ceil(Math.max(state.hour, ...rows.map((r) => r.t.hour[r.t.hour.length - 1]!)) * 6 + 0.5) / 6), span = to - from, x = (v: number) => `${((v - from) / span) * 100}%`;
  const step = [1 / 12, 1 / 6, 0.25, 0.5, 1, 2, 6, 12, 24].find((s) => span / s <= 9 * zoom) ?? 24, ticks: number[] = [];
  for (let v = Math.ceil(from / step) * step; v <= to + 1e-6; v += step) ticks.push(v);
  // Events closer than a finger can tell apart share one mark.
  const marks: AuditEntry[][] = [];
  for (const e of [...events].sort((a, b) => hourOf(a)! - hourOf(b)!)) { const l = marks[marks.length - 1]; if (l && ((hourOf(e)! - hourOf(l[0]!)!) / span) * zoom < 0.05) l.push(e); else marks.push([e]); }
  const tm = (v: number) => clock(world.start, v).time;
  return (
    <Page title="Mission timeline" about="Every mission of this exercise in scenario time, and everything that was decided." end={<><button className="btn" onClick={() => go("/playback/")}><Icon name="replay" size={16} />Play it back</button><button className="btn" disabled={!log.length} onClick={() => csv("rescuegrid-events-SIMULATION.csv", ["scenario_time", "clock_time_utc", "who", "action", "subject", "text"], log.map((e) => [hourOf(e) === null ? "" : `${clock(world.start, hourOf(e)!).day} ${tm(hourOf(e)!)}`, e.at, e.actor, e.action, e.subject, sentence(e)]))}><Icon name="download" size={16} />CSV</button></>}>
      {error && <Note tone="danger">{error}</Note>}
      {!rows.length ? <Empty title="No mission has started yet">Bars appear here once an approved mission starts.</Empty> : <>
        <div className="btns" style={{ marginBottom: 10, alignItems: "center" }}><button className="square" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom / 1.6))}><Icon name="minus" size={16} /></button><button className="square" aria-label="Zoom in" disabled={zoom > 8} onClick={() => setZoom(zoom * 1.6)}><Icon name="plus" size={16} /></button><span className="small soft">{clock(world.start, from).day}, {tm(from)} to {tm(to)} IST</span></div>
        <div className="gantt" tabIndex={0} role="group" aria-label="Missions over time"><div className="names"><div />{rows.map(({ m }) => <button key={m!.id} className="link" onClick={() => go("/approvals/", `mission-${m!.id}`)}><Icon name={m!.kind === "survey" ? "drone" : m!.plan.kind === "rescue" && m!.plan.mode === "vehicle" ? "truck" : "boat"} size={17} /><span>{m!.title}</span></button>)}<div>People</div></div>
          <div className="lanebox"><div className="lanesin" style={{ width: `${zoom * 100}%` }}>
            <div className="ticks">{ticks.map((v) => <span key={v} style={{ left: x(v) }}>{tm(v)}</span>)}</div>
            {rows.map(({ t, m }) => { const a = t.hour[0]!, b = t.hour[t.hour.length - 1]!, holds: [number, number][] = []; for (let i = 1; i < t.held.length; i++) if (t.held[i]) { const l = holds[holds.length - 1]; if (l && Math.abs(l[1] - t.hour[i - 1]!) < 1e-6) l[1] = t.hour[i]!; else holds.push([t.hour[i - 1]!, t.hour[i]!]); }
              return <div className="lane" key={m!.id}><button className={`bar2 ${m!.status}`} style={{ left: x(a), width: `max(6px, ${((b - a) / span) * 100}%)` }} title={`${m!.title}, ${tm(a)} to ${m!.status === "active" ? "now" : tm(b)}`} aria-label={`${m!.title}, ${m!.status}, from ${tm(a)}. Play from here`} onClick={() => go("/playback/", `hour-${a.toFixed(3)}`)}><span>{m!.status === "active" ? `${minutes(m!.plan.total_s)} planned` : minutes((b - a) * 3600)}</span></button>
                {holds.map(([p, q]) => <i key={p} className="held" style={{ left: x(p), width: `max(3px, ${((q - p) / span) * 100}%)` }} title="Holding" />)}</div>; })}
            <div className="lane people">{marks.map((g) => { const e = g[0]!, text = `${tm(hourOf(e)!)}: ${g.map(sentence).join(", ")}`; return <button key={e.seq} className={g.every((q) => q.action === "incident.on_board") ? "up" : "in"} style={{ left: x(hourOf(e)!) }} title={text} aria-label={text} onClick={() => go("/playback/", `hour-${hourOf(e)!.toFixed(3)}`)}>{g.length > 1 && <span>{g.length}</span>}</button>; })}</div>
            {ticks.map((v) => <i key={v} className="rule" style={{ left: x(v) }} />)}<i className="rule now" style={{ left: x(state.hour) }} /></div></div></div>
        <ul className="keys small" style={{ marginTop: 10 }}><li><i style={{ borderColor: "var(--info)" }} />Under way</li><li><i style={{ borderColor: "var(--safe)" }} />Completed</li><li><i style={{ borderColor: "var(--danger-fill)" }} />Aborted</li><li><i style={{ borderColor: "var(--decide)", borderTopStyle: "dashed" }} />Holding</li><li><span className="pip in" />Confirmed or reported</li><li><span className="pip up" />On board</li></ul></>}
      <Section title="Event log" end={<div className="btns">{TOPICS.map((t) => <button key={t} className="chip" aria-pressed={!off.includes(t)} onClick={() => setOff(off.includes(t) ? off.filter((o) => o !== t) : [...off, t])}>{t}</button>)}</div>}>
        {!log.length ? <Empty title="No events to show">{off.length ? "Some kinds are switched off above." : "They appear as people work."}</Empty> : <div className="scroll" style={{ maxHeight: 520 }} tabIndex={0} role="group" aria-label="Events table"><table className="tbl"><thead><tr><th>Scenario</th><th>What</th><th>Who</th><th className="n">Real time</th></tr></thead><tbody>{[...log].reverse().slice(0, 300).map((e) => <tr key={e.seq}><td className="num">{hourOf(e) === null ? "" : tm(hourOf(e)!)}</td><td>{sentence(e)}</td><td className="soft">{e.actor}</td><td className="n soft">{new Date(e.at).toLocaleTimeString("en-GB")}</td></tr>)}</tbody></table></div>}
      </Section>
    </Page>
  );
}
