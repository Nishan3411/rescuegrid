"use client";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/context";
import { depthAt } from "@/lib/flood";
import { clock, gridRef, plural } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { LineChart } from "../charts";
import { Icon } from "../icons";
import { Check, Empty, Facts, Page, Section, Seg } from "../ui";

export function useCell() {
  const { world } = useApp();
  return (x: number, y: number) => Math.min(world.rows - 1, Math.max(0, Math.floor((world.height - y) / world.cell))) * world.cols + Math.min(world.cols - 1, Math.max(0, Math.floor(x / world.cell)));
}

function Here({ at }: { at: [number, number] }) {
  const { grid, world, state, city } = useApp(), i = useCell()(...at);
  const depths = useMemo(() => state.stages.map((s) => depthAt(grid, i, s)), [state.stages, grid, i]);
  const now = depthAt(grid, i, state.stage), first = depths.findIndex((d) => d > 0.05), last = depths.length - 1 - [...depths].reverse().findIndex((d) => d > 0.05), top = Math.max(...depths);
  const t = (h: number) => { const c = clock(world.start, h); return `${c.day} ${c.time}`; };
  const place = city.pois.filter((p) => p.name).map((p) => ({ p, m: Math.hypot(p.x - at[0], p.y - at[1]) })).sort((a, b) => a.m - b.m)[0];
  return (
    <div className="stack">
      <Facts items={[["Grid square", gridRef(at[0], at[1], world.height)], ["Ground", <>{grid.ground[i]!.toFixed(1)} <small>m</small></>], ["Water now", <>{now.toFixed(1)} <small>m</small></>], ["Highest", <>{top.toFixed(1)} <small>m</small></>]]} />
      {top > 0.05 ? <LineChart label={`Water depth at ${gridRef(at[0], at[1], world.height)} over the scenario`} unit="m" x={t} ticks={[0, 48, 96, 143]} now={state.hour} height={150} lines={[{ name: "Depth", color: "var(--info)", values: depths, area: true, digits: 2 }]} idle={`Under water from ${t(first)} to ${t(last)}.`} table="Water depth every six hours" every={6} /> : <p>This place stays dry in the whole scenario.</p>}
      {place && <p className="small soft">Nearest named place: {place.p.name}, {Math.round(place.m)} m away.</p>}
    </div>
  );
}

export function Twin() {
  const { pick, setLayers, focus, follow, state, city, world, grid, incidents, missions } = useApp(), [prefs, setPrefs] = usePrefs(), cell = useCell();
  const [at, setAt] = useState<[number, number] | null>(null), [q, setQ] = useState(""), show = prefs.show;
  useEffect(() => { setLayers({ points: at ? [{ x: at[0], y: at[1], label: gridRef(at[0], at[1], world.height) }] : [] }); }, [at, setLayers, world.height]);
  const set = (k: keyof typeof show) => (v: boolean) => setPrefs({ show: { ...show, [k]: v } });
  const places = useMemo(() => city.pois.filter((p) => p.name && ["hospital", "fire_station", "police", "clinic"].includes(p.kind)).map((p) => ({ ...p, depth: depthAt(grid, cell(p.x, p.y), state.stage) })), [city, grid, state.stage]); // eslint-disable-line react-hooks/exhaustive-deps
  const wetHospitals = places.filter((p) => p.kind === "hospital" && p.depth > 0.05).length, list = places.filter((p) => (q ? p.name.toLowerCase().includes(q.toLowerCase()) : p.kind === "fire_station" || p.depth > 0.05)).sort((a, b) => b.depth - a.depth).slice(0, 12);
  const moving = [...state.drones.map((d) => ({ key: `drone-${d.mission}-${d.id}`, icon: "drone", name: `Drone ${d.id}`, text: `${Math.round(d.alt)} m up, battery ${Math.round(d.battery)} %` })), ...state.teams.filter((t) => t.state === "active").map((t) => ({ key: `team-${t.id}`, icon: t.mode === "boat" ? "boat" : "truck", name: t.name, text: t.held ? "holding" : "under way" }))];
  return (
    <Page title="Digital twin" about="The real city, with a simulated flood and simulated teams." end={<Seg label="Map view" value={prefs.flat ? "2d" : "3d"} options={[["3d", "3D"], ["2d", "2D"]]} onChange={(v) => setPrefs({ flat: v === "2d" })} />}>
      <div className="btns"><button className="btn go" onClick={() => void pick("Click any place on the map").then((p) => p && setAt(p))}><Icon name="target" size={16} />Inspect a place</button>{at && <button className="btn" onClick={() => setAt(null)}>Clear</button>}</div>
      {at && <Section title="At this place"><Here at={at} /></Section>}
      <Section title="Flood layers">
        <Check label="Water depth in four classes" checked={show.bands} onChange={set("bands")} /><Check label="Area the water reaches in 3 hours" checked={show.ahead} onChange={set("ahead")} /><Check label="Closed and wet roads" checked={show.roads} onChange={set("roads")} /><Check label="Rain at this hour" checked={show.weather} onChange={set("weather")} />
      </Section>
      <Section title="Follow">
        {!moving.length ? <Empty title="Nothing is moving">Start a mission, then follow its drones or team here.</Empty> : <ul className="rows">{moving.map((m) => <li key={m.key}><button className="row" onClick={() => follow(m.key)}><Icon name={m.icon} /><span className="grow"><strong>{m.name}</strong><small>{m.text}</small></span><span className="link small">Follow</span></button></li>)}</ul>}
      </Section>
      <Section title="Places">
        <label className="field"><span className="sr">Find a hospital, clinic or station</span><input type="search" value={q} placeholder="Find a hospital, clinic or station" onChange={(e) => setQ(e.target.value)} /></label>
        <ul className="rows" style={{ marginTop: 10 }}>{list.map((p) => <li key={p.id}><button className="row" onClick={() => focus(p.x, p.y, 420)}><Icon name="pin" /><span className="grow"><strong>{p.name}</strong><small>{p.kind.replaceAll("_", " ")}, {gridRef(p.x, p.y, world.height)}</small></span><span className={`num small ${p.depth > 0.05 ? "" : "soft"}`}>{p.depth > 0.05 ? `${p.depth.toFixed(1)} m of water` : "dry"}</span></button></li>)}</ul>
        <p className="hint" style={{ marginTop: 10 }}>{plural(wetHospitals, "hospital")} of {places.filter((p) => p.kind === "hospital").length} stand in water at this stage, going by the 30 m cell they are in. {plural(incidents.filter((i) => i.status === "open").length, "open incident")}, {plural(missions.filter((m) => m.status === "active").length, "mission")} under way.</p>
      </Section>
      <Section title="What is real"><p className="hint">Terrain, streets, buildings, rain and satellite images are real data. The river stage is a scenario setting, and the flood is a simple model: water rises evenly along the river and fills what it can reach. It has no currents and no drains. Heights are drawn at 2.5 times, and drones and teams larger than life.</p></Section>
    </Page>
  );
}
