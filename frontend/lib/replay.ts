import { positionAt } from "./domain.ts";
import type { Unit } from "./scene";
import type { AuditEntry, History, Mission, Team } from "./types";

/** Linear reading of a sorted series; null outside of it when ``edge`` is false. */
export function readAt(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (!n) return 0;
  if (x <= xs[0]!) return ys[0]!;
  if (x >= xs[n - 1]!) return ys[n - 1]!;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m]! <= x) lo = m; else hi = m; }
  const w = xs[hi]! - xs[lo]!;
  return w > 0 ? ys[lo]! + ((ys[hi]! - ys[lo]!) * (x - xs[lo]!)) / w : ys[hi]!;
}

export const hourOf = (e: AuditEntry): number | null => (typeof e.detail.at_hour === "number" ? e.detail.at_hour : null);

export interface Moment { units: Unit[]; labels: Record<string, string>; hidden: string[]; running: number[] }

/** Where everything was at a scenario hour, rebuilt from the recorded progress and the approved plans. */
export function momentAt(h: History, missions: Mission[], teams: Team[], stations: Record<string, { x: number; y: number }>, hour: number): Moment {
  const units: Unit[] = [], labels: Record<string, string> = {}, running: number[] = [], byId = new Map(missions.map((m) => [m.id, m]));
  const place = new Map(teams.map((t) => [t.id, { ...(stations[t.base_name] ?? t), state: "available", since: -1 }]));
  for (const t of h.tracks) {
    const m = byId.get(t.mission), first = t.hour[0], last = t.hour[t.hour.length - 1];
    if (!m || first === undefined || last === undefined || hour < first) continue;
    const elapsed = readAt(t.hour, t.elapsed, hour), on = hour <= last && elapsed < m.plan.total_s;
    if (on) running.push(m.id);
    if (m.plan.kind === "rescue") {
      const p = place.get(m.plan.team);
      if (p && first >= p.since) { const [x, y] = positionAt(m.plan, elapsed); place.set(m.plan.team, { x, y, state: on ? "active" : "available", since: first }); }
    } else if (on) for (const d of m.plan.drones) {
      const i = Math.min(d.track.length - 1, elapsed / m.plan.dt), a = d.track[Math.floor(i)]!, b = d.track[Math.min(d.track.length - 1, Math.floor(i) + 1)]!, f = i - Math.floor(i), key = `drone-${m.id}-${d.id}`;
      units.push({ key, kind: "drone", x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, alt: a[2] + (b[2] - a[2]) * f, state: a[4], swath: m.plan.swath });
      labels[key] = d.id;
    }
  }
  for (const t of teams) { const p = place.get(t.id)!, key = `team-${t.id}`; units.push({ key, kind: t.mode, x: p.x, y: p.y, alt: 0, state: p.state }); labels[key] = t.name; }

  const shown = new Set<string>(), gone = new Set<string>(), known = new Set<string>();
  for (const e of h.entries) {
    const at = hourOf(e), id = e.action === "detection.confirm" ? `incident-${String(e.detail.incident)}` : e.subject.replace(" ", "-");
    if (e.action === "detection.confirm" || e.action === "incident.report") { known.add(id); if (at !== null && at <= hour + 1e-6) shown.add(id); }
    if ((e.action === "incident.on_board" || e.action === "incident.close") && at !== null && at <= hour) gone.add(id);
  }
  return { units, labels, running, hidden: [...known].filter((id) => !shown.has(id) || gone.has(id)) };
}

/** One readable line per log entry. */
export function sentence(e: AuditEntry): string {
  const s = e.subject.charAt(0).toUpperCase() + e.subject.slice(1), d = e.detail as Record<string, string | number | null | undefined>;
  const known: Record<string, string> = {
    "mission.submit": `${s} sent for approval`, "mission.approve": `${s} approved`, "mission.reject": `${s} rejected`, "mission.start": `${s} started`, "mission.complete": `${s} completed`,
    "mission.hold": `${s} holding: ${d.reason ?? ""}`, "mission.resume": `${s} moving again`, "mission.aborted": `${s} aborted`, "mission.cancelled": `${s} cancelled`,
    "detection.confirm": `${s} confirmed as incident ${d.incident}`, "detection.reject": `${s} rejected${d.note ? `: ${d.note}` : ""}`, "incident.report": `${s} reported by phone`, "incident.on_board": `${s} on board`, "incident.close": `${s} closed without a rescue`,
    "clip.process": `Scan of ${e.subject} started`, "clip.done": `Scan of ${e.subject} found ${d.candidates} candidates`, "clip.upload": `${s} added: ${d.title}`, "message.draft": `${s} drafted for ${d.audience}`, "message.approve": `${s} approved, not sent`, "message.withdraw": `${s} withdrawn`,
    "priority.weights": "Priority weights changed", "scenario.peak": `Highest stage set to ${d.peak_stage} m`, "exercise.new": `Exercise ${d.exercise} started`, login: `${s} signed in`, "user.create": `Account ${e.subject} created`, "user.disable": `Account ${e.subject} disabled`,
    "clock.set": [d.hour !== null && d.hour !== undefined ? "Clock moved" : "", d.running === undefined || d.running === null ? "" : d.running ? "Clock started" : "Clock paused", d.speed ? `Speed set to ${d.speed}×` : ""].filter(Boolean).map((t, i) => (i ? t.charAt(0).toLowerCase() + t.slice(1) : t)).join(", ") || "Clock changed",
  };
  return known[e.action] ?? `${e.action.replaceAll(".", " ")}, ${e.subject}`;
}
export const topic = (a: string): string => (a.startsWith("mission") ? "Missions" : a.startsWith("detection") || a.startsWith("clip") ? "Search" : a.startsWith("incident") ? "People" : a.startsWith("message") ? "Messages" : "System");
