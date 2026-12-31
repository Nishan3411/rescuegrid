"use client";
import { useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { clock, pct } from "@/lib/format";
import { useApi } from "@/lib/useApi";
import type { FloodSeries } from "@/lib/types";
import { LineChart } from "../charts";
import { Facts, Note, Page, Section, Slider } from "../ui";

export function Disaster() {
  const { state, world, can, act, layers, setLayers } = useApp(), { data: s, error } = useApi<FloodSeries>("/api/flood/series", state.peak_stage);
  const [peak, setPeak] = useState(state.peak_stage), hour = Math.round(layers.hour ?? state.hour);
  const t = (h: number) => { const c = clock(world.start, h); return `${c.day} ${c.time}`; }, look = (h: number) => setLayers({ hour: h });
  const crest = s ? s.stage_m.indexOf(Math.max(...s.stage_m)) : 0, left = crest - state.hour;
  const chart = (name: string, unit: string, values: number[], color: string, digits = 1, max?: number) => <LineChart label={`${name} over the scenario`} unit={unit} x={t} ticks={[0, 24, 48, 72, 96, 120]} now={hour} height={158} lines={[{ name, color, values, area: true, digits }]} max={max} onPick={look} table={`${name}, every six hours`} every={6} idle={`Now ${values[hour]!.toFixed(digits)} ${unit}. Click the chart to look at another hour on the map.`} />;
  return (
    <Page title="Disaster overview" about={s ? (left > 0.5 ? `The water still rises for ${Math.round(left)} hours, until ${t(crest)}.` : left > -0.5 ? "The river is at its highest now." : `The highest point was ${Math.round(-left)} hours ago.`) : "Working out every hour of the flood"}>
      {error && <Note tone="danger">{error}</Note>}
      {s && <>
        <Facts items={[["Under water", <>{s.flooded_km2[hour]} <small>km²</small></>], ["River stage", <>{s.stage_m[hour]} <small>m</small></>], ["Closed to trucks", <>{s.roads_impassable_km[hour]} <small>of {Math.round(s.roads_total_km)} km</small></>], ["Buildings in water", <>{s.buildings[hour]!.toLocaleString("en-IN")} <small>of {s.buildings_total.toLocaleString("en-IN")}</small></>], ["Hospitals, clinics", <>{s.health[hour]} <small>of {s.health_total}</small></>], ["Of the map", pct(s.flooded_km2[hour]! / ((world.width * world.height) / 1e6))]]} />
        <Section title="Flooded area">{chart("Flooded area", "km²", s.flooded_km2, "var(--info)", 2)}</Section>
        <Section title="Roads closed to trucks">{chart("Closed roads", "km", s.roads_impassable_km, "var(--danger)")}<p className="hint">Closed means more than 0.5 m of water somewhere along the road.</p></Section>
        <Section title="Buildings standing in water">{chart("Buildings", "buildings", s.buildings, "var(--decide)", 0)}<p className="hint">A building counts when the 30 m cell under its centre is wet. It says nothing about people inside.</p></Section>
      </>}
      <Section title="Scenario">
        <Slider label="Highest river stage" min={2} max={9} step={0.25} value={peak} unit=" m" disabled={!can("configure")} onChange={setPeak} help={can("configure") ? "Metres above the river surface in the elevation data." : "Only the commander can change this."} />
        {peak !== state.peak_stage && <div className="btns" style={{ marginTop: 10 }}><button className="btn go" onClick={() => void act(() => send("POST", "/api/scenario", { peak_stage: peak }), `Highest stage set to ${peak} m`)}>Apply {peak} m</button><button className="btn" onClick={() => setPeak(state.peak_stage)}>Undo</button></div>}
        <p className="hint" style={{ marginTop: 10 }}>The timing follows the rain that fell from 24 to 29 August 2024 (ERA5). The height is a choice for the exercise, not a measurement of that flood.</p>
      </Section>
    </Page>
  );
}
