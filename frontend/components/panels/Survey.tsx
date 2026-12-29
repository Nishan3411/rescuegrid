"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { useApp, type Area } from "@/lib/context";
import { minutes } from "@/lib/format";
import type { SurveySim } from "@/lib/types";
import { Facts, Notice, Section, Slider } from "../ui";

export function SurveyPanel() {
  const { world, teams, can, act, pick, setLayers, focus, open } = useApp();
  const [area, setArea] = useState<Area>({ x: 5250, y: 4680, width: 700, height: 560 });
  const [drones, setDrones] = useState(3);
  const [altitude, setAltitude] = useState(60);
  const [wind, setWind] = useState(3);
  const [seed, setSeed] = useState(1);
  const [base, setBase] = useState<[number, number]>([teams[0]?.x ?? 4242, teams[0]?.y ?? 2949]);
  const [sim, setSim] = useState<SurveySim | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setSim(null); }, [area, drones, altitude, wind, seed, base]);
  useEffect(() => { setLayers({ survey: { area, alt: altitude, sim: sim ?? undefined }, points: [{ x: base[0], y: base[1], label: "H" }] }); }, [area, altitude, sim, base, setLayers]);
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
    <>
      <p>Plan a search area. The full flight is simulated first, and the commander approves exactly that flight.</p>
      <Facts items={[["Area", `${Math.round(area.width)} × ${Math.round(area.height)} m`], ["Base", `${Math.round(Math.hypot(area.x - base[0], area.y - base[1]))} m away`]]} />
      <p className="btns">
        <button className="btn" onClick={() => void corners()}>Draw the area</button>
        <button className="btn" onClick={() => void pick("Click where the drones take off").then((p) => p && setBase(p))}>Move the base</button>
        <button className="btn" onClick={() => focus(area.x + area.width / 2, area.y + area.height / 2, 1700)}>Show area</button>
      </p>
      <Slider label="Drones" min={1} max={6} step={1} value={drones} onChange={setDrones} />
      <Slider label="Lowest altitude" min={30} max={120} step={5} unit=" m" value={altitude} onChange={setAltitude} help="Each further drone flies 12 m higher." />
      <Slider label="Mean wind" min={0} max={7} step={0.5} unit=" m/s" value={wind} onChange={setWind} />
      <Slider label="Random seed" min={0} max={50} step={1} value={seed} onChange={setSeed} help="Sets wind direction and gusts. The same seed repeats the same flight." />
      <p className="btns">
        <button className="btn" disabled={busy || !can("plan")} onClick={() => void run(async () => setSim(await send<SurveySim>("POST", "/api/surveys/preview", body)))}>{busy ? "Simulating" : "Simulate flight"}</button>
        {sim?.finished && <button className="btn primary" disabled={busy} onClick={() => void run(() => send("POST", "/api/surveys", body), "Sent for approval").then((ok) => ok && open("missions"))}>Send for approval</button>}
      </p>
      {!can("plan") && <Notice>Your role cannot plan flights.</Notice>}
      {sim && (
        <Section title="Simulated flight">
          <Facts items={[["Duration", minutes(sim.duration)], ["Coverage", `${(sim.coverage * 100).toFixed(1)} %`], ["Lanes", sim.lanes], ["Closest approach", sim.min_separation === null ? "does not apply" : `${sim.min_separation.toFixed(0)} m`]]} />
          <table className="grid"><thead><tr><th>Drone</th><th className="n">Altitude</th><th className="n">Flights</th><th className="n">Lowest battery</th></tr></thead>
            <tbody>{sim.drones.map((d) => <tr key={d.id}><th scope="row">{d.id}</th><td className="n">{d.altitude} m</td><td className="n">{d.sorties}</td><td className="n">{d.min_battery.toFixed(0)} %</td></tr>)}</tbody></table>
          {!sim.finished && <Notice tone="bad">The fleet cannot finish this area. Reduce it or add drones.</Notice>}
        </Section>)}
      <p className="hint">The drones survey only. They do not detect people here: detection runs on the footage you scan.</p>
    </>
  );
}
