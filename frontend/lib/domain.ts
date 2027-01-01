import { densify } from "../twin/field.ts";
import type { RouteLine } from "./scene";
import type { Incident, Mission, Pt, RescuePlan } from "./types";

export const EXPOSURES = [["in_water", "In the water"], ["on_vehicle", "On a vehicle or tree"], ["on_roof", "On a roof"], ["on_ground", "On dry ground"]] as const;
export const NEEDS = [["none", "None reported"], ["vulnerable", "Children or elderly"], ["medical", "Medical emergency"]] as const;
export const exposure = (v: string) => EXPOSURES.find(([k]) => k === v)?.[1] ?? v;
export const need = (v: string) => NEEDS.find(([k]) => k === v)?.[1] ?? v;
export const FACTORS: Record<string, string> = { exposure: "Exposure", depth: "Water depth", rising: "Water rising", vulnerability: "Vulnerability", people: "People", isolation: "Boat only", waiting: "Waiting time" };
export const ROUTE_COLOR = { boat: "#6fd3ff", vehicle: "#ffd97a" } as const;
/** Orange waits for a person, green has been approved. */
export const MISSION_COLOR: Record<string, string> = { pending: "#ff6a2b", approved: "#3ed49a", active: "#3ed49a", completed: "#8fa6b3" };

export const live = (m: Mission) => m.status === "pending" || m.status === "approved" || m.status === "active";

/** The approved path of a rescue as a line for the map. */
export function missionLine(m: Mission): RouteLine[] {
  if (m.plan.kind !== "rescue") return [];
  return [{ pts: m.plan.pts, color: MISSION_COLOR[m.status] ?? "#8fa6b3", dashed: m.status === "pending", flow: m.status === "active", width: 5 }];
}

/** Position on a plan after ``elapsed`` seconds. Mirrors position_at on the server. */
export function positionAt(p: Pick<RescuePlan, "pts" | "t">, elapsed: number): Pt {
  const { t, pts } = p, last = t.length - 1;
  if (elapsed <= t[0]!) return pts[0]!;
  if (elapsed >= t[last]!) return pts[last]!;
  let lo = 0, hi = last;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m]! <= elapsed) lo = m; else hi = m; }
  const f = (elapsed - t[lo]!) / (t[hi]! - t[lo]! || 1), a = pts[lo]!, b = pts[hi]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/** Weighted average of the factors, as on the server, so new weights can be tried before they are applied. */
export function scoreWith(i: Incident, weights: Record<string, number>): number {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  return total ? (100 * Object.entries(weights).reduce((a, [k, w]) => a + w * (i.priority.factors[k] ?? 0), 0)) / total : 0;
}

export const people = (list: Incident[], ...status: Incident["status"][]) => list.filter((i) => status.includes(i.status)).reduce((n, i) => n + i.people, 0);

/** Water depth along a route, sampled every ``step`` metres. */
export function profile(pts: Pt[], depth: (x: number, y: number) => number, step = 30): { m: number[]; depth: number[] } {
  const line = densify(pts, step), m = [0], out = [depth(...line[0]!)];
  for (let i = 1; i < line.length; i++) {
    m.push(m[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
    out.push(depth(...line[i]!));
  }
  return { m, depth: out };
}
