"use client";
import { useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { km, minutes } from "@/lib/format";
import type { RouteResult } from "@/lib/types";
import { Empty, Facts, Section } from "../ui";
import { ROUTE_COLOR } from "./Missions";

type Mode = "vehicle" | "boat";
export function RoutePanel() {
  const { act, pick, setLayers } = useApp();
  const [a, setA] = useState<[number, number] | null>(null);
  const [b, setB] = useState<[number, number] | null>(null);
  const [res, setRes] = useState<Partial<Record<Mode, RouteResult | string>> | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose() {
    const p = await pick("Click the start");
    if (!p) return;
    setLayers({ points: [{ x: p[0], y: p[1], label: "A" }], routes: [] });
    const q = await pick("Click the destination");
    if (!q) return;
    setA(p); setB(q); setRes(null);
    setLayers({ points: [{ x: p[0], y: p[1], label: "A" }, { x: q[0], y: q[1], label: "B" }] });
    await find(p, q);
  }
  async function find(p: [number, number], q: [number, number]) {
    setBusy(true);
    await act(async () => {
      const out: Partial<Record<Mode, RouteResult | string>> = {};
      for (const mode of ["vehicle", "boat"] as const) {
        try { out[mode] = await send<RouteResult>("POST", "/api/route", { x1: p[0], y1: p[1], x2: q[0], y2: q[1], mode }); }
        catch (e) { out[mode] = (e as Error).message; }
      }
      setRes(out);
      setLayers({ routes: (["vehicle", "boat"] as const).flatMap((m) => { const r = out[m]; return r && typeof r !== "string" ? [{ pts: r.pts, color: ROUTE_COLOR[m] }] : []; }) });
    });
    setBusy(false);
  }

  return (
    <>
      <p>Compare a truck and a boat team between two points, on the roads as they are flooded now.</p>
      <p className="btns"><button className="btn primary" onClick={() => void choose()}>{a ? "Choose other points" : "Choose two points"}</button>
        {a && b && <button className="btn" disabled={busy} onClick={() => void find(a, b)}>Route again</button>}</p>
      {!res && !busy && <Empty>Choose a start and a destination on the map.</Empty>}
      {busy && <p role="status">Finding routes</p>}
      {res && (["vehicle", "boat"] as const).map((m) => {
        const r = res[m];
        return (
          <Section key={m} title={m === "vehicle" ? "Truck" : "Boat team"} aside={<span className="swatch" style={{ background: ROUTE_COLOR[m] }} aria-hidden="true" />}>
            {typeof r === "string" || !r ? <p className="notice warn">{r}</p> : (
              <>
                <Facts items={[["Time", minutes(r.seconds)], ["Distance", km(r.metres)], ["Through water", km(r.wet_metres)], ["Deepest", `${r.max_depth.toFixed(1)} m`]]} />
                <p className="hint">A* and Dijkstra agree on {r.seconds.toFixed(1)} s. A* looked at {r.expanded.toLocaleString("en-IN")} junctions, Dijkstra at {r.dijkstra.expanded.toLocaleString("en-IN")}.</p>
                <details><summary>Road by road</summary><ol className="steps">{r.steps.map((s, i) => <li key={i}>{s.road}<span>{km(s.m)}{s.depth > 0.1 ? `, ${s.depth.toFixed(1)} m water` : ""}</span></li>)}</ol></details>
              </>)}
          </Section>);
      })}
      <p className="hint">Trucks stop at 0.5 m of water. Boat teams tow on dry roads, wade when it is shallow, and float beyond 0.5 m. These limits are planning assumptions.</p>
    </>
  );
}
