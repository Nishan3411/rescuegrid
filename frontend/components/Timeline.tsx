"use client";
import { useState } from "react";
import { clock } from "@/lib/format";
import { stageAt } from "@/lib/flood";
import type { State, World } from "@/lib/types";

const W = 1000, RAIN = 26, STAGE = 62;

/** River stage and hourly rain over the event, with the time slider on top. */
export function Timeline(p: { world: World; state: State; hour: number; canSet: boolean; busy: boolean; onHour: (h: number | null) => void;
  onClock: (c: { hour?: number; running?: boolean; speed?: number }) => void }) {
  const { stages, rain } = p.state;
  const [hover, setHover] = useState<number | null>(null);
  const n = stages.length, max = Math.ceil(Math.max(...stages, 6)), rmax = Math.max(...rain, 1);
  const x = (h: number) => (h / (n - 1)) * W;
  const y = (s: number) => RAIN + 6 + (1 - s / max) * STAGE;
  const line = stages.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(s).toFixed(1)}`).join("");
  const at = clock(p.world.start, p.hour), looking = Math.abs(p.hour - p.state.hour) > 0.05;
  const h = hover ?? p.hour, tip = clock(p.world.start, h);

  return (
    <section className="timeline" aria-label="Flood timeline">
      <div className="time-now">
        <strong>{at.time}</strong><span>{at.day} IST</span>
        <span className="stage-now">{stageAt(stages, p.hour).toFixed(1)} m river stage</span>
      </div>
      <div className="time-plot">
        <svg viewBox={`0 0 ${W} ${RAIN + STAGE + 8}`} preserveAspectRatio="none" aria-hidden="true"
          onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setHover(((e.clientX - b.left) / b.width) * (n - 1)); }}
          onPointerLeave={() => setHover(null)}>
          {rain.map((r, i) => r > 0.1 && <rect key={i} x={x(i) - 2.6} width={5.2} y={0} height={(r / rmax) * RAIN} className="rain" />)}
          <path d={`${line}L${W},${RAIN + STAGE + 8}L0,${RAIN + STAGE + 8}Z`} className="stage-fill" />
          <path d={line} className="stage-line" vectorEffect="non-scaling-stroke" />
          <line x1={x(p.state.hour)} x2={x(p.state.hour)} y1={0} y2={RAIN + STAGE + 8} className="now" vectorEffect="non-scaling-stroke" />
          {looking && <line x1={x(p.hour)} x2={x(p.hour)} y1={0} y2={RAIN + STAGE + 8} className="looking" vectorEffect="non-scaling-stroke" />}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={RAIN + STAGE + 8} className="hover" vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className="lab lab-rain">Rain, up to {rmax.toFixed(0)} mm/h (ERA5)</span>
        <span className="lab lab-stage">River stage, 0 to {max} m (scenario)</span>
        {hover !== null && <span className="tip" style={{ left: `${Math.min(88, Math.max(4, x(hover) / 10))}%` }}>{tip.day} {tip.time}: {stageAt(stages, hover).toFixed(1)} m, rain {(rain[Math.round(hover)] ?? 0).toFixed(1)} mm/h</span>}
        <input type="range" min={0} max={n - 1} step={0.25} value={p.hour} aria-label="Look at the flood at another time"
          aria-valuetext={`${at.day} ${at.time}, river stage ${stageAt(stages, p.hour).toFixed(1)} metres`} onChange={(e) => p.onHour(Number(e.target.value))} />
      </div>
      <div className="time-ctl">
        {looking ? (
          <>
            <span className="looking-tag">Looking ahead or back</span>
            <button className="btn small" onClick={() => p.onHour(null)}>Back to now</button>
            {p.canSet && <button className="btn small" disabled={p.busy} onClick={() => p.onClock({ hour: p.hour })}>Set scenario here</button>}
          </>
        ) : (
          <>
            <button className="btn small" disabled={!p.canSet} onClick={() => p.onClock({ running: !p.state.running })}>{p.state.running ? "Pause" : "Run"} clock</button>
            <label className="speed">Speed
              <select value={p.state.speed} disabled={!p.canSet} onChange={(e) => p.onClock({ speed: Number(e.target.value) })}>
                {[...new Set([1, 10, 60, 180, 600, p.state.speed])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
            </label>
          </>
        )}
      </div>
    </section>
  );
}
