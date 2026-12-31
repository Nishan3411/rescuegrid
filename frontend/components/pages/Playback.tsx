"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/context";
import { stageAt } from "@/lib/flood";
import { clock } from "@/lib/format";
import { hourOf, momentAt, sentence, topic } from "@/lib/replay";
import { useApi } from "@/lib/useApi";
import type { History } from "@/lib/types";
import { Icon } from "../icons";
import { Empty, Facts, Note, Page, Section, Seg } from "../ui";

export function Playback() {
  const { missions, teams, city, world, state, setLayers, selected, go, frame, incidents } = useApp(), { data: h, error } = useApi<History>("/api/history"), [hour, setHour] = useState<number | null>(null), [play, setPlay] = useState(false), [speed, setSpeed] = useState<"60" | "300" | "900">("300"), list = useRef<HTMLOListElement>(null);
  const events = useMemo(() => (h?.entries ?? []).filter((e) => hourOf(e) !== null && topic(e.action) !== "System").sort((a, b) => hourOf(a)! - hourOf(b)! || a.seq - b.seq), [h]);
  const stations = useMemo(() => Object.fromEntries(city.pois.filter((p) => p.kind === "fire_station").map((p) => [p.name, { x: p.x, y: p.y }])), [city]);
  const from = events.length ? hourOf(events[0]!)! : 0, to = h ? Math.max(from, h.hour, ...h.tracks.map((t) => t.hour[t.hour.length - 1] ?? 0)) : 0, at = hour ?? from;
  const wanted = selected?.startsWith("hour-") ? Number(selected.slice(5)) : null;
  useEffect(() => { if (wanted !== null && Number.isFinite(wanted)) setHour(wanted); }, [wanted]);
  const now = useMemo(() => (h && events.length ? momentAt(h, missions, teams, stations, at) : null), [h, events.length, missions, teams, stations, at]);
  useEffect(() => { if (now) setLayers({ replay: { hour: at, units: now.units, labels: now.labels, hidden: now.hidden }, routes: missions.filter((m) => now.running.includes(m.id)).flatMap((m) => (m.plan.kind === "rescue" ? [{ pts: m.plan.pts, color: "#3ed49a", width: 4 }] : [])) }); }, [now, at, missions, setLayers]);
  useEffect(() => {
    if (!play) return;
    let last = performance.now(), id = 0;
    const step = (t: number) => { const d = Math.min(0.2, (t - last) / 1000); last = t; setHour((v) => { const n = (v ?? from) + (d * Number(speed)) / 3600; if (n >= to) { setPlay(false); return to; } return n; }); id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [play, speed, from, to]);
  const current = events.reduce((k, e, i) => (hourOf(e)! <= at + 1e-6 ? i : k), -1), t = clock(world.start, at);
  useEffect(() => { const el = list.current?.querySelector<HTMLElement>("[aria-current]"); if (el && list.current && play) list.current.scrollTop = el.offsetTop - 120; }, [current, play]);
  if (error) return <Page title="Playback"><Note tone="danger">{error}</Note></Page>;
  if (h && !events.length) return <Page title="Playback" about="Watch this exercise again."><Empty title="Nothing has happened yet" action={<button className="btn" onClick={() => go("/")}>Go to mission control</button>}>Decisions and missions are recorded from the first one on.</Empty></Page>;
  return (
    <Page title="Playback" about={`Exercise ${h?.exercise ?? ""}, from the recorded log. This changes nothing.`}>
      <div className="deck">
        <div className="btns" style={{ alignItems: "center" }}><button className="btn go" onClick={() => { if (at >= to - 1e-6) setHour(from); setPlay(!play); }}><Icon name={play ? "pause" : "play"} size={16} />{play ? "Pause" : at >= to - 1e-6 && hour !== null ? "Play again" : "Play"}</button>
          <Seg label="Playback speed" value={speed} options={[["60", "60×"], ["300", "300×"], ["900", "900×"]]} onChange={setSpeed} /><strong className="num" style={{ marginLeft: "auto", fontSize: "1.125rem" }}>{t.time}</strong></div>
        <input type="range" min={from} max={Math.max(to, from + 0.01)} step={0.002} value={at} aria-label="Moment" aria-valuetext={`${t.day} ${t.time}`} style={{ "--at": `${((at - from) / Math.max(0.01, to - from)) * 100}%` } as React.CSSProperties} onChange={(e) => { setPlay(false); setHour(Number(e.target.value)); }} />
        <div className="pips" aria-hidden="true">{events.map((e) => <i key={e.seq} style={{ left: `${((hourOf(e)! - from) / Math.max(0.01, to - from)) * 100}%` }} />)}</div>
        <div className="btns"><button className="btn small" disabled={current < 1} onClick={() => { setPlay(false); const e = [...events].reverse().find((x) => hourOf(x)! < at - 0.002); if (e) setHour(hourOf(e)); }}>Event before</button><button className="btn small" disabled={current >= events.length - 1} onClick={() => { setPlay(false); const e = events.find((x) => hourOf(x)! > at + 0.002); if (e) setHour(hourOf(e)); }}>Next event</button><button className="btn small" onClick={() => frame([...(now?.units ?? []), ...incidents].map((q) => [q.x, q.y]))}>Show the action</button></div>
      </div>
      <Section title="At this moment"><Facts items={[["River stage", <>{stageAt(state.stages, at).toFixed(2)} <small>m</small></>], ["Missions under way", now?.running.length ?? 0], ["Events so far", <>{current + 1} <small>of {events.length}</small></>]]} /></Section>
      <Section title="What happened"><ol className="story pick" ref={list}>{events.map((e, i) => <li key={e.seq} data-past={i <= current || undefined}><button aria-current={i === current ? "step" : undefined} onClick={() => { setPlay(false); setHour(hourOf(e)); }}><span className="num">{clock(world.start, hourOf(e)!).time}</span><span>{sentence(e)}<small>{e.actor}</small></span></button></li>)}</ol></Section>
      <p className="hint" style={{ marginTop: 16 }}>Positions come from the approved plans and the progress that was recorded about every 20 scenario seconds. The water is recalculated with today’s scenario setting. If the clock was moved back during the exercise, events are ordered by scenario time, not by when they were made.</p>
    </Page>
  );
}
