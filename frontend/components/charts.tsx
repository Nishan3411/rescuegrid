"use client";
import { useEffect, useRef, useState } from "react";

export interface Line { name: string; color: string; values: number[]; unit?: string; digits?: number; area?: boolean; dash?: string }

/** Lines over a shared x axis. Arrow keys and the pointer read values; the table holds all of them. */
export function LineChart(p: { label: string; lines: Line[]; x: (i: number) => string; unit: string; ticks: number[]; height?: number; now?: number | null; max?: number; table?: string; every?: number;
  onPick?: (i: number) => void; idle?: string }) {
  const [at, setAt] = useState<number | null>(null), svg = useRef<SVGSVGElement>(null);
  // Drawn at its real width, so the text keeps its size in a narrow panel.
  const [W, setW] = useState(400);
  useEffect(() => { const el = svg.current!, o = new ResizeObserver(() => setW(Math.max(240, Math.round(el.clientWidth)))); o.observe(el); return () => o.disconnect(); }, []);
  const H = p.height ?? 170, L = 34, R = 6, T = 8, B = 24, n = p.lines[0]!.values.length;
  const max = p.max ?? nice(Math.max(...p.lines.flatMap((l) => l.values), 1e-6));
  const x = (i: number) => L + (i / Math.max(1, n - 1)) * (W - L - R), y = (v: number) => T + (1 - v / max) * (H - T - B);
  const move = (d: number) => setAt((k) => Math.min(n - 1, Math.max(0, (k ?? Math.round(p.now ?? 0)) + d)));
  const shown = at ?? null, every = Math.max(1, Math.ceil((p.ticks.length * 66) / (W - L - R)));
  return (
    <figure className="plot">
      {p.lines.length > 1 && <ul className="keys">{p.lines.map((l) => <li key={l.name}><i style={{ borderColor: l.color, borderTopStyle: l.dash ? "dashed" : "solid" }} />{l.name}</li>)}</ul>}
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-label={`${p.label}. Arrow keys read values.`}
        onKeyDown={(e) => { const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: -12, PageDown: 12 }[e.key]; if (d) { e.preventDefault(); move(d); } if (e.key === "Enter" && at !== null) p.onPick?.(at); }}
        onPointerMove={(e) => { const b = svg.current!.getBoundingClientRect(); setAt(Math.min(n - 1, Math.max(0, Math.round(((((e.clientX - b.left) / b.width) * W - L) / (W - L - R)) * (n - 1))))); }}
        onPointerLeave={() => setAt(null)} onClick={() => at !== null && p.onPick?.(at)} style={p.onPick ? { cursor: "pointer" } : undefined}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line className="grid" x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} /><text x={L - 7} y={y(max * f) + 4} textAnchor="end">{short(max * f)}</text></g>)}
        {p.ticks.filter((_, k) => k % every === 0).map((i) => <text key={i} x={x(i)} y={H - 6} textAnchor={i >= n - 1 ? "end" : i === 0 ? "start" : "middle"}>{p.x(i).replace(/ 00:00$/, "")}</text>)}
        {p.lines.map((l) => { const d = l.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(""); return (
          <g key={l.name}>{l.area && <path d={`${d}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={l.color} opacity={0.14} />}<path d={d} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeDasharray={l.dash} /></g>); })}
        {p.now !== null && p.now !== undefined && <line x1={x(p.now)} x2={x(p.now)} y1={T} y2={H - B} stroke="var(--text)" strokeWidth={1.5} />}
        {shown !== null && <g><line className="cross" x1={x(shown)} x2={x(shown)} y1={T} y2={H - B} />{p.lines.map((l) => <circle key={l.name} cx={x(shown)} cy={y(l.values[shown]!)} r={4} fill={l.color} stroke="var(--panel)" strokeWidth={2} />)}</g>}
      </svg>
      <figcaption aria-live="polite">{shown === null ? p.idle ?? `In ${p.unit}.` : <>{p.x(shown)}: {p.lines.map((l, i) => <span key={l.name}>{i > 0 && ", "}{p.lines.length > 1 && `${l.name.toLowerCase()} `}<b>{l.values[shown]!.toFixed(l.digits ?? 1)}</b> {l.unit ?? p.unit}</span>)}</>}</figcaption>
      {p.table && <details className="tablet"><summary>Show as a table</summary><div className="scroll" style={{ maxHeight: 260 }} tabIndex={0} role="group" aria-label={`${p.table}, table`}><table className="tbl"><caption>{p.table}</caption>
        <thead><tr><th>Time</th>{p.lines.map((l) => <th key={l.name} className="n">{l.name} ({l.unit ?? p.unit})</th>)}</tr></thead>
        <tbody>{p.lines[0]!.values.map((_, i) => i % (p.every ?? 1) === 0 && <tr key={i}><th scope="row">{p.x(i)}</th>{p.lines.map((l) => <td key={l.name} className="n">{l.values[i]!.toFixed(l.digits ?? 1)}</td>)}</tr>)}</tbody></table></div></details>}
    </figure>
  );
}
const nice = (v: number) => { const p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 4 ? 4 : m <= 5 ? 5 : m <= 8 ? 8 : 10) * p; };
const short = (v: number) => (v >= 10000 ? `${v / 1000}k` : String(Math.round(v * 100) / 100));

export function Bars({ items, max, highlight }: { items: [string, number, string][]; max?: number; highlight?: string }) {
  const top = max ?? Math.max(...items.map(([, v]) => v), 1e-6);
  return <ul>{items.map(([k, v, l]) => <li key={k} className={`bar ${k === highlight ? "now" : ""}`}><span>{k}</span><span><i style={{ width: `${(v / top) * 100}%` }} /></span><b>{l}</b></li>)}</ul>;
}
