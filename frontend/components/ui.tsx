"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "./icons";

export function Page({ title, about, end, children }: { title: string; about?: ReactNode; end?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="page-head"><div><h1>{title}</h1>{about && <p>{about}</p>}</div>{end && <div className="end">{end}</div>}</header>
      {children}
    </>
  );
}

export function Section({ title, children, end }: { title: string; children: ReactNode; end?: ReactNode }) {
  const id = useId();
  return (
    <section className="sect" aria-labelledby={id}>
      <header><h2 id={id}>{title}</h2>{end && <div className="end">{end}</div>}</header>
      {children}
    </section>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}
export function Note({ tone = "", children }: { tone?: "" | "decide" | "danger" | "info" | "safe"; children: ReactNode }) {
  return <p className={`note ${tone}`} role={tone === "danger" ? "alert" : undefined}>{children}</p>;
}
export const Tag = ({ tone = "", children }: { tone?: string; children: ReactNode }) => <span className={`tag ${tone}`}>{children}</span>;

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="facts" data-n={items.length}>{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export function Slider(p: { label: string; min: number; max: number; step: number; value: number; unit?: string; disabled?: boolean; help?: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="slide">
      <label htmlFor={id}>{p.label}</label><output htmlFor={id}>{p.value}{p.unit ?? ""}</output>
      <input id={id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={p.disabled} aria-describedby={p.help ? `${id}-h` : undefined}
        style={{ "--at": `${((p.value - p.min) / (p.max - p.min)) * 100}%` } as React.CSSProperties} onChange={(e) => p.onChange(Number(e.target.value))} />
      {p.help && <small id={`${id}-h`}>{p.help}</small>}
    </div>
  );
}

export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
export function Check({ label, checked, onChange, swatch, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; swatch?: string; hint?: string; disabled?: boolean }) {
  return <label className="check"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{swatch && <i style={{ background: swatch }} />}{label}{hint && <small>{hint}</small>}</label>;
}

const LOOK: Record<string, [string, string?]> = {
  pending: ["decide", "Needs approval"], approved: ["safe", "Approved"], active: ["info", "Under way"], completed: ["safe", "Completed"], rejected: ["", "Rejected"],
  cancelled: ["", "Cancelled"], aborted: ["danger", "Aborted"], open: ["danger", "Waiting"], assigned: ["decide", "Assigned"], on_board: ["info", "On board"],
  delivered: ["safe", "At a hospital"], closed: ["", "Closed"], confirmed: ["safe", "Confirmed"], ready: ["", "Not scanned"], processing: ["info", "Scanning"],
  done: ["safe", "Scanned"], failed: ["danger", "Failed"], available: ["safe", "Available"], draft: ["decide", "Draft"], withdrawn: ["", "Withdrawn"],
};
export const Status = ({ value, label }: { value: string; label?: string }) => <Tag tone={LOOK[value]?.[0]}>{label ?? LOOK[value]?.[1] ?? value.replaceAll("_", " ")}</Tag>;
export const statusName = (v: string) => LOOK[v]?.[1] ?? v;

/** Keeps focus inside a dialog and gives it back afterwards. */
export function Modal({ label, className, onClose, children }: { label: string; className: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, el = box.current!;
    const list = () => [...el.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input,select,textarea,[tabindex='0']")];
    (el.querySelector<HTMLElement>("[data-first]") ?? list()[0] ?? el).focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close.current(); }
      if (e.key !== "Tab") return;
      const all = list(), first = all[0], last = all[all.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); before?.focus?.(); };
  }, []);
  return <div className="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div ref={box} role="dialog" aria-modal="true" aria-label={label} className={className} tabIndex={-1}>{children}</div></div>;
}
export function Side({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <Modal label={title} className="side" onClose={onClose}><header><h2>{title}</h2><button className="square" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>{children}</Modal>;
}

export function csv(name: string, head: string[], rows: (string | number | null)[][]) {
  // A leading =, +, - or @ would run as a formula in a spreadsheet.
  const cell = (v: string | number | null) => { const s = v === null ? "" : String(v), t = typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([[head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
