"use client";
import { useMemo, useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { stageAt } from "@/lib/flood";
import { clock } from "@/lib/format";
import { Icon } from "../icons";

const W = 1000, RAIN = 20, H = 66;

/** Rain and river stage for the whole scenario. Dragging looks at another hour without changing the exercise. */
export function TimeBar() {
  const { world, state, layers, setLayers, can, act } = useApp(), { stages, rain } = state;
  const [hover, setHover] = useState<number | null>(null);
  const n = stages.length, max = Math.ceil(Math.max(...stages, 6)), rmax = Math.max(...rain, 1), hour = layers.hour ?? state.hour, looking = layers.hour !== null;
  const x = (h: number) => (h / (n - 1)) * W, y = (s: number) => RAIN + 4 + (1 - s / max) * (H - RAIN - 5);
  const { line, bars } = useMemo(() => ({ line: stages.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(s).toFixed(1)}`).join(""), bars: rain.map((r, i) => r > 0.1 && <rect key={i} x={x(i) - 2.4} width={4.8} y={0} height={(r / rmax) * RAIN} className="rainbar" />) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stages, rain]);
  const at = clock(world.start, hour), tip = hover === null ? null : clock(world.start, hover);
  const set = (c: { hour?: number; running?: boolean; speed?: number }) => void act(() => send("POST", "/api/clock", c)).then((ok) => { if (ok && c.hour !== undefined) setLayers({ hour: null }); });
  const busy = state.missions.length > 0;

  return (
    <section className="tline" aria-label="Flood timeline">
      {looking && !layers.replay && <div className="away">
        <strong>Looking at {at.day} {at.time}</strong><span className="soft">River stage {stageAt(stages, hour).toFixed(1)} m. The exercise has not moved.</span>
        <button className="btn small" onClick={() => setLayers({ hour: null })}>Back to now</button>
        {can("plan") && <button className="btn small" disabled={busy} title={busy ? "Not while a mission is under way" : undefined} onClick={() => set({ hour })}>Move the exercise here</button>}
      </div>}
      <div className="ctl">
        <button className="btn small" disabled={!can("plan") || !!layers.replay} onClick={() => set({ running: !state.running })}><Icon name={state.running ? "pause" : "play"} size={15} />{state.running ? "Pause" : "Run"}</button>
        <label className="speed"><span className="sr">Clock speed</span><select value={state.speed} disabled={!can("plan") || !!layers.replay} onChange={(e) => set({ speed: Number(e.target.value) })} style={{ minHeight: 30 }}>
          {[...new Set([1, 10, 60, 180, 600, state.speed])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
      </div>
      <div className="plot" onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setHover(Math.min(n - 1, Math.max(0, ((e.clientX - b.left) / b.width) * (n - 1)))); }} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {bars}
          <path d={`${line}L${W},${H}L0,${H}Z`} className="fill" /><path d={line} className="stageline" vectorEffect="non-scaling-stroke" />
          <line x1={x(state.hour)} x2={x(state.hour)} y1={0} y2={H} className="nowline" vectorEffect="non-scaling-stroke" />
          {looking && <line x1={x(hour)} x2={x(hour)} y1={0} y2={H} className="lookline" vectorEffect="non-scaling-stroke" />}
        </svg>
        {[0, 24, 48, 72, 96, 120].map((h) => <span key={h} className="day" style={{ left: `${x(h) / 10}%` }}>{clock(world.start, h).day}</span>)}
        <span className="names">Rain to {rmax.toFixed(0)} mm/h (ERA5)<br />River stage to {max} m (scenario)</span>
        {tip && hover !== null && <span className="tip" style={{ left: `${Math.min(88, Math.max(10, x(hover) / 10))}%` }}>{tip.day} {tip.time}, {stageAt(stages, hover).toFixed(1)} m, rain {(rain[Math.round(hover)] ?? 0).toFixed(1)} mm/h</span>}
        <input type="range" min={0} max={n - 1} step={0.25} value={hour} disabled={!!layers.replay} aria-label="Look at the flood at another time" aria-valuetext={`${at.day} ${at.time}, river stage ${stageAt(stages, hour).toFixed(1)} metres`} onChange={(e) => setLayers({ hour: Number(e.target.value) })} />
        <span className="ring" />
      </div>
    </section>
  );
}
