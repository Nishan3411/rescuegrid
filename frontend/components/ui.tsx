"use client";
import { useId, type ReactNode } from "react";

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return (
    <section className="block" aria-labelledby={id}>
      <div className="block-head"><h3 id={id}>{title}</h3>{aside}</div>
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "bad" | "good"; children: ReactNode }) {
  return <p className={`notice ${tone}`} role={tone === "bad" ? "alert" : undefined}>{children}</p>;
}

export const Tag = ({ tone, children }: { tone?: string; children: ReactNode }) => <span className={`tag ${tone ?? ""}`}>{children}</span>;

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="facts">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export function Slider(p: { label: string; min: number; max: number; step: number; value: number; unit?: string; disabled?: boolean;
  help?: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="slider">
      <label htmlFor={id}>{p.label}</label><output htmlFor={id}>{p.value}{p.unit ?? ""}</output>
      <input id={id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={p.disabled}
        aria-describedby={p.help ? `${id}-h` : undefined} onChange={(e) => p.onChange(Number(e.target.value))} />
      {p.help && <small id={`${id}-h`}>{p.help}</small>}
    </div>
  );
}

const MISSION_TONE: Record<string, string> = {
  pending: "warn", approved: "ok", active: "live", completed: "done", rejected: "off", cancelled: "off", aborted: "bad",
  open: "bad", assigned: "warn", on_board: "live", delivered: "done", closed: "off", confirmed: "ok", ready: "", processing: "live",
  done: "done", failed: "bad", available: "ok",
};
export const Status = ({ value, label }: { value: string; label?: string }) =>
  <Tag tone={MISSION_TONE[value]}>{label ?? value.replaceAll("_", " ")}</Tag>;
