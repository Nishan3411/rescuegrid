"use client";
import { useApp } from "@/lib/context";
import { clock } from "@/lib/format";
import { useApi } from "@/lib/useApi";
import type { Forecast } from "@/lib/types";
import { LineChart } from "../charts";
import { Facts, Note, Page, Section } from "../ui";

const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function Weather() {
  const { state, world, layers, setLayers } = useApp(), { data: f, error } = useApi<Forecast>("/api/forecast"), hour = Math.round(layers.hour ?? state.hour);
  const t = (h: number) => { const c = clock(world.start, h); return `${c.day} ${c.time}`; }, sum = (a: number, b: number) => state.rain.slice(Math.max(0, a), Math.max(0, b)).reduce((x, y) => x + y, 0), h1 = f?.horizons[0], r = h1?.models.ridge;
  return (
    <Page title="Weather" about="Rain that really fell over Vadodara, and what it does to the river in this exercise.">
      <Facts items={[["Rain this hour", <>{(state.rain[hour] ?? 0).toFixed(1)} <small>mm</small></>], ["Last 24 hours", <>{sum(hour - 23, hour + 1).toFixed(0)} <small>mm</small></>], ["Next 6 hours", <>{sum(hour + 1, hour + 7).toFixed(0)} <small>mm</small></>], ["Whole event", <>{sum(0, 144).toFixed(0)} <small>mm</small></>]]} />
      <Section title="Hourly rain"><LineChart label="Hourly rain" unit="mm/h" x={t} ticks={[0, 24, 48, 72, 96, 120]} now={hour} height={150} lines={[{ name: "Rain", color: "var(--info)", values: state.rain, area: true }]} onPick={(h) => setLayers({ hour: h })} table="Rain every three hours" every={3} idle="ERA5 reanalysis, 24 to 29 August 2024. Click to look at that hour on the map." />
        <p className="hint">ERA5 averages over about 25 km, so local cloudbursts are flatter here than they were on the street. “Next 6 hours” uses the rain that did fall: the exercise knows the future, a real operation would not.</p></Section>
      <Section title="River stage"><LineChart label="River stage" unit="m" x={t} ticks={[0, 24, 48, 72, 96, 120]} now={hour} height={150} lines={[{ name: "Stage", color: "var(--info)", values: state.stages, digits: 2 }]} onPick={(h) => setLayers({ hour: h })} idle="Shaped by the rain, scaled to the height the commander set." /></Section>
      <Section title="Can rain predict the river?">
        {error && <Note tone="danger">{error}</Note>}
        {!f && !error && <p role="status">Running the experiment</p>}
        {f && h1 && r && <div className="stack">
          <p>An experiment on 2019 to 2024 data: does a regression on rain and past flow beat assuming that nothing changes?</p>
          <Note tone="decide">A little better on average, but not when it matters. One day ahead it missed {r.high_flow_misses} of {r.high_flow_hits + r.high_flow_misses} high-flow days. Assuming no change missed {h1.models.persistence.high_flow_misses}.</Note>
          <LineChart label="One-day-ahead forecasts in August and September 2024. Both methods missed the peak" unit="m³/s" x={(i) => day(f.series.dates[i]!)} ticks={[0, 9, 18, 27, 36]} lines={[{ name: "GloFAS", color: "var(--text)", values: f.series.observed }, { name: "Regression", color: "var(--info)", values: f.series.ridge }, { name: "No change", color: "var(--decide)", values: f.series.persistence, dash: "5 4" }]} table="Discharge, one day ahead" />
          <table className="tbl"><caption>Mean absolute error in m³/s on {h1.n_test} test days</caption><thead><tr><th>Days ahead</th><th className="n">No change</th><th className="n">Regression</th><th className="n">Error cut (95 % range)</th></tr></thead>
            <tbody>{f.horizons.map((h) => { const m = h.models.ridge; return <tr key={h.horizon_days}><th scope="row">{h.horizon_days}</th><td className="n">{h.models.persistence.mae.toFixed(2)}</td><td className="n">{m.mae.toFixed(2)}</td><td className="n">{Math.round(m.mae_skill_vs_persistence! * 100)} % ({Math.round(m.skill_ci95![0] * 100)} to {Math.round(m.skill_ci95![1] * 100)})</td></tr>; })}</tbody></table>
          <p className="hint">The target is GloFAS, itself a computer model driven by ERA5 rain, because no open gauge record of the Vishwamitri was found. So this says nothing about skill against the real river, and it does not drive the flood on the map. With the rain of the coming days known perfectly, the one-day error would be {h1.models.ridge_perfect_rain.mae.toFixed(2)}.</p>
        </div>}
      </Section>
    </Page>
  );
}
