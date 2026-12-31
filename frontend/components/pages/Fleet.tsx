"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { useApp, type Area } from "@/lib/context";
import { gridRef, minutes, plural } from "@/lib/format";
import type { SurveySim } from "@/lib/types";
import { Empty, Facts, Note, Page, Section, Slider } from "../ui";

const DOING: Record<string, string> = { queued: "waits to take off", climb: "climbing", transit: "on its way", survey: "searching", return: "flying home", hold: "waits to land", descend: "landing", swap: "changing battery", idle: "back at base" };

export function Fleet() {
  const { world, teams, state, missions, can, act, pick, setLayers, focus, frame, go, follow, selected } = useApp();
  const [area, setArea] = useState<Area>({ x: 5250, y: 4680, width: 700, height: 560 }), [drones, setDrones] = useState(3), [altitude, setAltitude] = useState(60), [wind, setWind] = useState(3), [seed, setSeed] = useState(1);
  const [base, setBase] = useState<[number, number]>([teams[0]?.x ?? 4242, teams[0]?.y ?? 2949]), [sim, setSim] = useState<SurveySim | null>(null), [busy, setBusy] = useState(false), [plan, setPlan] = useState(!state.drones.length);
  const live = state.drones, active = missions.filter((m) => m.kind === "survey" && m.status === "active");
  useEffect(() => { setSim(null); }, [area, drones, altitude, wind, seed, base]);
  useEffect(() => {
    if (plan) setLayers({ survey: { area, alt: altitude, sim: sim ?? undefined }, points: [{ x: base[0], y: base[1], label: "Base" }] });
    else { const p = active[0]?.plan; setLayers({ points: [], survey: p?.kind === "survey" ? { area: p.request, sim: p, alt: p.request.altitude } : null }); }
  }, [area, altitude, sim, base, setLayers, plan, active[0]?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const p = active[0]?.plan, a = p?.kind === "survey" ? p.request : area;
    if (!selected) frame([[a.x, a.y], [a.x + a.width, a.y + a.height], ...live.map((d): [number, number] => [d.x, d.y])]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const body = { ...area, base_x: base[0], base_y: base[1], drones, altitude, seed, wind };
  async function corners() {
    const a = await pick("Click the first corner of the area");
    if (!a) return;
    const b = await pick("Click the opposite corner");
    if (!b) return;
    const w = Math.min(3000, Math.max(100, Math.abs(a[0] - b[0]))), h = Math.min(3000, Math.max(100, Math.abs(a[1] - b[1])));
    setArea({ x: Math.min(world.width - w - 1, Math.max(0, Math.min(a[0], b[0]))), y: Math.min(world.height - h - 1, Math.max(0, Math.min(a[1], b[1]))), width: Math.round(w), height: Math.round(h) });
  }
  const run = async (job: () => Promise<unknown>, done?: string) => { setBusy(true); const ok = await act(job, done); setBusy(false); return ok; };
  return (
    <Page title="Drone fleet" about={live.length ? `${plural(live.filter((d) => d.alt > 1).length, "drone")} in the air, all simulated.` : "Plan a search. The whole flight is simulated before anyone approves it."}>
      {live.length > 0 && <Section title="In this mission">
        <ul className="rows">{live.map((d) => <li key={`${d.mission}-${d.id}`}><button className="row" onClick={() => follow(`drone-${d.mission}-${d.id}`)}><span className="big">{d.id}</span><span className="grow"><strong>{DOING[d.state] ?? d.state}</strong><small>{Math.round(d.alt)} m up, {gridRef(d.x, d.y, world.height)}</small>
          <progress className={d.battery < 30 ? "low" : ""} max={100} value={d.battery} aria-label={`Battery of ${d.id}`} /></span><span className="num small">{Math.round(d.battery)} %</span></button></li>)}</ul>
        <div className="btns" style={{ marginTop: 12 }}><button className="btn" onClick={() => go("/feeds/")}>See what they see</button>{!plan && <button className="btn" onClick={() => setPlan(true)}>Plan another search</button>}</div>
      </Section>}
      {plan && <Section title="Plan a search">
        <div className="stack">
          <Facts items={[["Area", <>{Math.round(area.width)} × {Math.round(area.height)} <small>m</small></>], ["Corner", gridRef(area.x, area.y + area.height - 1, world.height)], ["From the base", <>{Math.round(Math.hypot(area.x - base[0], area.y - base[1]))} <small>m</small></>]]} />
          <div className="btns"><button className="btn" onClick={() => void corners()}>Draw the area</button><button className="btn" onClick={() => void pick("Click where the drones take off").then((p) => p && setBase(p))}>Move the base</button><button className="btn" onClick={() => focus(area.x + area.width / 2, area.y + area.height / 2, 1500)}>Show it</button></div>
          <Slider label="Drones" min={1} max={6} step={1} value={drones} onChange={setDrones} />
          <Slider label="Lowest altitude" min={30} max={120} step={5} unit=" m" value={altitude} onChange={setAltitude} help="Each further drone flies 12 m higher." />
          <Slider label="Mean wind" min={0} max={7} step={0.5} unit=" m/s" value={wind} onChange={setWind} />
          <Slider label="Random seed" min={0} max={50} step={1} value={seed} onChange={setSeed} help="Sets wind direction and gusts. The same seed repeats the same flight." />
          <div className="btns"><button className={`btn ${sim?.finished ? "" : "go"}`} disabled={busy || !can("plan")} onClick={() => void run(async () => setSim(await send<SurveySim>("POST", "/api/surveys/preview", body)))}>{busy ? "Simulating" : "Simulate the flight"}</button>
            {sim?.finished && <button className="btn go" disabled={busy} onClick={() => void run(async () => { const r = await send<{ mission: number }>("POST", "/api/surveys", body); go("/approvals/", `mission-${r.mission}`); }, "Sent for approval")}>Send for approval</button>}</div>
          {!can("plan") && <Note>Your role cannot plan flights.</Note>}
          {sim && <><Facts items={[["Duration", minutes(sim.duration)], ["Coverage", `${(sim.coverage * 100).toFixed(1)} %`], ["Lanes", sim.lanes], ["Closest approach", sim.min_separation === null ? "one drone" : <>{sim.min_separation.toFixed(0)} <small>m</small></>]]} />
            <table className="tbl"><thead><tr><th>Drone</th><th className="n">Altitude</th><th className="n">Flights</th><th className="n">Lowest battery</th></tr></thead><tbody>{sim.drones.map((d) => <tr key={d.id}><th scope="row">{d.id}</th><td className="n">{d.altitude} m</td><td className="n">{d.sorties}</td><td className="n">{d.min_battery.toFixed(0)} %</td></tr>)}</tbody></table>
            {!sim.finished && <Note tone="danger">The fleet cannot finish this area. Make it smaller or add drones.</Note>}</>}
        </div></Section>}
      {!live.length && !plan && <Empty title="No drone is flying" />}
      <p className="hint" style={{ marginTop: 20 }}>These drones only fly. People are searched for in the footage you scan, not in this simulation. No real aircraft can be controlled from here.</p>
    </Page>
  );
}
