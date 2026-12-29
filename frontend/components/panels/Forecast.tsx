"use client";
import { useEffect, useRef, useState } from "react";
import { get } from "@/lib/api";
import type { Forecast } from "@/lib/types";
import { Notice, Section } from "../ui";

const SERIES = [["observed", "GloFAS", "var(--series-1)"], ["ridge", "Regression", "var(--series-2)"], ["persistence", "Persistence", "var(--series-3)"]] as const;

function Chart({ s }: { s: Forecast["series"] }) {
  const [i, setI] = useState<number | null>(null);
  const box = useRef<SVGSVGElement>(null);
  const W = 380, H = 190, L = 28, R = 8, T = 8, B = 22, n = s.dates.length, max = 45;
  const x = (k: number) => L + (k / (n - 1)) * (W - L - R), y = (v: number) => T + (1 - v / max) * (H - T - B);
  const label = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  const move = (d: number) => setI((k) => Math.min(n - 1, Math.max(0, (k ?? 17) + d)));
  return (
    <figure className="chart">
      <ul className="legend">{SERIES.map(([k, l, c]) => <li key={k}><span style={{ background: c }} />{l}</li>)}</ul>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-label="One-day-ahead discharge forecasts, 10 August to 15 September 2024. The modelled peak of 41.6 on 27 August was missed by both methods. Arrow keys read values."
        onKeyDown={(e) => { if (e.key === "ArrowLeft") move(-1); if (e.key === "ArrowRight") move(1); }}
        onPointerMove={(e) => { const b = box.current!.getBoundingClientRect(); setI(Math.min(n - 1, Math.max(0, Math.round((((e.clientX - b.left) / b.width) * W - L) / (W - L - R) * (n - 1))))); }}
        onPointerLeave={() => setI(null)}>
        {[0, 10, 20, 30, 40].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="gridline" /><text x={L - 5} y={y(v) + 3.5} textAnchor="end">{v}</text></g>)}
        {[0, 9, 18, 27, 36].map((k) => <text key={k} x={x(k)} y={H - 6} textAnchor={k === 36 ? "end" : k === 0 ? "start" : "middle"}>{label(s.dates[k]!)}</text>)}
        {[...SERIES].reverse().map(([k, , c]) => <path key={k} d={s[k].map((v, j) => `${j ? "L" : "M"}${x(j).toFixed(1)},${y(v).toFixed(1)}`).join("")} stroke={c} fill="none" strokeWidth={2} strokeLinejoin="round" />)}
        {i !== null && <g><line x1={x(i)} x2={x(i)} y1={T} y2={H - B} className="cross" />{SERIES.map(([k, , c]) => <circle key={k} cx={x(i)} cy={y(s[k][i]!)} r={4} fill={c} className="dot" />)}</g>}
      </svg>
      <figcaption aria-live="polite">{i === null ? "Discharge in m³/s, one day ahead. Move over the chart for values." : `${label(s.dates[i]!)}: ${SERIES.map(([k, l]) => `${l} ${s[k][i]!.toFixed(1)}`).join(", ")} m³/s`}</figcaption>
    </figure>
  );
}

export function ForecastPanel() {
  const [f, setF] = useState<Forecast | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { get<Forecast>("/api/forecast").then(setF).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!f) return <p role="status">Running the experiment</p>;
  const h1 = f.horizons[0]!, r = h1.models.ridge;
  return (
    <>
      <p>Can rainfall and past flow predict the river a few days ahead, better than assuming nothing changes?</p>
      <Notice tone="warn">A little better on average, but not when it matters. One day ahead the regression missed {r.high_flow_misses} of {r.high_flow_hits + r.high_flow_misses} high-flow days. Persistence missed {h1.models.persistence.high_flow_misses}.</Notice>
      <Section title="The August 2024 flood"><Chart s={f.series} />
        <details><summary>Show as a table</summary><div className="scroll"><table className="grid"><thead><tr><th>Day</th>{SERIES.map(([k, l]) => <th key={k} className="n">{l}</th>)}</tr></thead>
          <tbody>{f.series.dates.map((d, i) => <tr key={d}><th scope="row">{d}</th>{SERIES.map(([k]) => <td key={k} className="n">{f.series[k][i]!.toFixed(1)}</td>)}</tr>)}</tbody></table></div></details>
      </Section>
      <Section title="Test years 2019 to 2024, June to October">
        <table className="grid"><thead><tr><th>Days ahead</th><th className="n">Persistence error</th><th className="n">Regression error</th><th className="n">Error cut in % (95 % range)</th><th className="n">With perfect rain forecast</th></tr></thead>
          <tbody>{f.horizons.map((h) => { const m = h.models.ridge; return (
            <tr key={h.horizon_days}><th scope="row">{h.horizon_days}</th><td className="n">{h.models.persistence.mae.toFixed(2)}</td><td className="n">{m.mae.toFixed(2)}</td>
              <td className="n">{Math.round(m.mae_skill_vs_persistence! * 100)} ({Math.round(m.skill_ci95![0] * 100)} to {Math.round(m.skill_ci95![1] * 100)})</td><td className="n">{h.models.ridge_perfect_rain.mae.toFixed(2)}</td></tr>); })}</tbody></table>
        <p className="hint">Mean absolute error in m³/s on {h1.n_test} days. Trained on {h1.n_train + h1.n_valid} earlier days. The last column uses the rain that really fell, so it is a limit, not a usable forecast.</p>
      </Section>
      <p className="hint">The target is GloFAS, itself a computer model driven by ERA5 rainfall, because no open gauge record of the Vishwamitri was found. These results say nothing about skill against the real river. The forecast does not drive the flood map.</p>
    </>
  );
}
