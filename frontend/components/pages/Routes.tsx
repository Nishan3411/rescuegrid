"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { ROUTE_COLOR } from "@/lib/domain";
import { gridRef, km, minutes } from "@/lib/format";
import type { RouteResult } from "@/lib/types";
import { DepthProfile } from "./Approvals";
import { Empty, Facts, Note, Page, Section, Seg } from "../ui";

type Mode = "vehicle" | "boat";
type Result = Partial<Record<Mode, RouteResult | string>>;
const NAME = { vehicle: "Truck", boat: "Boat team" };

export function Routes() {
  const { pick, setLayers, focus, world, state, teams, incidents } = useApp();
  const [ends, setEnds] = useState<[[number, number], [number, number]] | null>(null), [res, setRes] = useState<Result | null>(null), [busy, setBusy] = useState(false), [when, setWhen] = useState<"plan" | "dry" | "crest">("plan");
  const crest = Math.max(...state.stages);
  async function find(p: [number, number], q: [number, number], w = when) {
    setBusy(true);
    const out: Result = {}, stage = w === "dry" ? 0 : w === "crest" ? crest : undefined;
    for (const mode of ["vehicle", "boat"] as const) try { out[mode] = await send<RouteResult>("POST", "/api/route", { x1: p[0], y1: p[1], x2: q[0], y2: q[1], mode, ...(stage !== undefined && { stage }) }); } catch (e) { out[mode] = (e as Error).message; }
    setRes(out);
    setBusy(false);
  }
  async function choose() {
    const p = await pick("Click the start");
    if (!p) return;
    setLayers({ points: [{ x: p[0], y: p[1], label: "Start" }], routes: [] });
    const q = await pick("Click the destination");
    if (!q) { setLayers({ points: [] }); return; }
    setEnds([p, q]);
    await find(p, q);
  }
  useEffect(() => {
    if (!ends) return;
    setLayers({ points: [{ x: ends[0][0], y: ends[0][1], label: "Start" }, { x: ends[1][0], y: ends[1][1], label: "End" }], routes: res ? (["vehicle", "boat"] as const).flatMap((m) => { const r = res[m]; return r && typeof r !== "string" ? [{ pts: r.pts, color: ROUTE_COLOR[m], width: 5, flow: true }] : []; }) : [] });
  }, [ends, res, setLayers]);
  const open = incidents.filter((i) => i.status === "open" || i.status === "assigned").slice(0, 4), base = teams.find((t) => t.state === "available") ?? teams[0];
  const quick = (x: number, y: number) => { if (!base) return; const a: [number, number] = [base.x, base.y], b: [number, number] = [x, y]; setEnds([a, b]); focus((a[0] + x) / 2, (a[1] + y) / 2, Math.max(1200, Math.hypot(a[0] - x, a[1] - y) * 1.6)); void find(a, b); };
  return (
    <Page title="Route planning" about="A truck and a boat team between the same two places, on the roads as the water leaves them.">
      <div className="btns"><button className="btn go" onClick={() => void choose()}>{ends ? "Choose other places" : "Choose two places"}</button></div>
      {!ends && open.length > 0 && base && <Section title={`From ${base.name} to someone waiting`}><ul className="rows">{open.map((i) => <li key={i.id}><button className="row" onClick={() => quick(i.x, i.y)}><span className="grow"><strong>Incident {i.id}</strong><small>{i.people} {i.people === 1 ? "person" : "people"}, {gridRef(i.x, i.y, world.height)}</small></span><span className="link small">Find routes</span></button></li>)}</ul></Section>}
      {!ends && !open.length && <div style={{ marginTop: 16 }}><Empty title="No route yet">Choose a start and a destination on the map.</Empty></div>}
      {ends && <Section title={`${gridRef(...ends[0], world.height)} to ${gridRef(...ends[1], world.height)}`}>
        <Seg label="Water level" value={when} options={[["dry", "No flood"], ["plan", "Next 2 hours"], ["crest", "Highest water"]]} onChange={(w) => { setWhen(w); void find(ends[0], ends[1], w); }} />
        {busy && <p role="status" style={{ marginTop: 12 }}>Finding routes</p>}</Section>}
      {res && !busy && (["vehicle", "boat"] as const).map((m) => { const r = res[m]; return (
        <Section key={m} title={NAME[m]} end={<span className="swatch" style={{ background: ROUTE_COLOR[m] }} aria-hidden="true" />}>
          {typeof r === "string" || !r ? <Note tone="danger">{r?.replace(/^no vehicle/, "No truck").replace(/^no boat/, "No boat")}</Note> : <div className="stack">
            <Facts items={[["Time", minutes(r.seconds)], ["Distance", km(r.metres)], ["Through water", km(r.wet_metres)], ["Deepest", `${r.max_depth.toFixed(1)} m`]]} />
            <DepthProfile pts={r.pts} stage={r.stage} limit={0.5} />
            <details className="tablet"><summary>Road by road</summary><ol className="roadlist">{r.steps.map((s, i) => <li key={i}>{s.road}<span className="num">{km(s.m)}{s.depth > 0.1 ? `, ${s.depth.toFixed(1)} m deep` : ""}</span></li>)}</ol></details>
            <p className="hint">A* and Dijkstra agree on {r.seconds.toFixed(1)} s. A* looked at {r.expanded.toLocaleString("en-IN")} junctions, Dijkstra at {r.dijkstra.expanded.toLocaleString("en-IN")}.</p></div>}
        </Section>); })}
      <p className="hint" style={{ marginTop: 20 }}>Trucks stop at 0.5 m of water. Boat teams tow on dry roads, wade when it is shallow and float beyond 0.5 m. These limits are planning assumptions.</p>
    </Page>
  );
}
