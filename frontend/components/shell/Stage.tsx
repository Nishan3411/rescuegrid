"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/context";
import { gridRef } from "@/lib/format";
import { useDay, useMotion, usePrefs } from "@/lib/prefs";
import { MapScene, type Marker, type Probe, type Show, type Unit } from "@/lib/scene";
import type { Beacon } from "@/twin/marks";
import { Icon } from "../icons";
import { Check } from "../ui";

export interface MapApi { scene: MapScene | null }
interface Pin { id: string; x: number; y: number; alt?: number; cls: string; text: string; label: string; solid?: boolean }

function usePins(): Pin[] {
  const { detections, incidents, state, layers, selected } = useApp();
  return useMemo(() => {
    const out: Pin[] = [], back = layers.replay;
    if (!back) {
      for (const d of state.drones) out.push({ id: `drone-${d.mission}-${d.id}`, x: d.x, y: d.y, alt: d.alt, cls: "drone", text: d.id, label: `Drone ${d.id}, ${d.state}, battery ${Math.round(d.battery)} percent, simulated` });
      for (const t of state.teams) out.push({ id: `team-${t.id}`, x: t.x, y: t.y, cls: `team${t.held ? " held" : ""}`, text: t.name, label: `${t.name}, ${t.state === "active" ? "under way" : t.state}${t.source === "mqtt" ? ", position from MQTT" : ", simulated position"}` });
    } else for (const u of back.units) out.push({ id: u.key, x: u.x, y: u.y, alt: u.alt, cls: u.kind === "drone" ? "drone" : "team", text: back.labels[u.key] ?? u.key, label: `${back.labels[u.key] ?? u.key}, replayed` });
    for (const i of incidents) {
      if (i.status === "closed" || (back ? back.hidden.includes(`incident-${i.id}`) : i.status === "delivered" || i.status === "on_board")) continue;
      const s = i.priority.score;
      out.push({ id: `incident-${i.id}`, x: i.x, y: i.y, cls: `inc ${s >= 60 ? "high" : s >= 40 ? "mid" : "low"}`, text: String(i.people), label: `Incident ${i.id}, priority ${s}, ${i.people} ${i.people === 1 ? "person" : "people"}` });
    }
    if (!back) for (const d of detections) if (d.status === "pending" && d.x !== null && d.y !== null) out.push({ id: `detection-${d.id}`, x: d.x, y: d.y, cls: "det", text: "?", label: `Unreviewed candidate ${d.id}, model score ${d.score.toFixed(2)}` });
    for (const [k, q] of layers.points.entries()) out.push({ id: `point-${k}`, x: q.x, y: q.y, cls: "point", text: q.label, label: `Point ${q.label}`, solid: true });
    // The selected one is placed first, so it is never folded into another pin.
    return out.sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  }, [detections, incidents, state.drones, state.teams, layers.points, layers.replay, selected]);
}

/** Places where somebody has to decide: candidates, and plans that wait for a second person. What was just accepted stands in green for a moment. */
function useBeacons(): Beacon[] {
  const { detections, missions, layers } = useApp(), before = useRef(new Set<string>()), [won, setWon] = useState<Beacon[]>([]);
  const [open, good] = useMemo(() => {
    const open: Beacon[] = [], good: Beacon[] = [];
    for (const d of detections) if (d.x !== null && d.y !== null && (d.status === "pending" || d.status === "confirmed")) (d.status === "pending" ? open : good).push({ id: `detection-${d.id}`, x: d.x, y: d.y, tone: d.status === "pending" ? "decide" : "safe" });
    for (const m of missions) if (m.status === "pending" || m.status === "approved") {
      const p = m.plan, at = p.kind === "rescue" ? { x: p.pts[0]![0], y: p.pts[0]![1] } : { x: p.request.x + p.request.width / 2, y: p.request.y + p.request.height / 2 };
      (m.status === "pending" ? open : good).push({ id: `mission-${m.id}`, ...at, tone: m.status === "pending" ? "decide" : "safe" });
    }
    return [open, good];
  }, [detections, missions]);
  useEffect(() => {
    const now = good.filter((g) => before.current.has(g.id));
    before.current = new Set(open.map((b) => b.id));
    if (!now.length) return;
    setWon((old) => [...old, ...now]);
    setTimeout(() => setWon((old) => old.filter((b) => !now.includes(b))), 3200);
  }, [open, good]);
  return useMemo(() => (layers.replay ? [] : [...open, ...won]), [layers.replay, open, won]);
}

function LayerBox({ show, setShow }: { show: Show; setShow: (s: Show) => void }) {
  const { state } = useApp(), set = (k: keyof Show) => (v: boolean) => setShow({ ...show, [k]: v });
  return (
    <section className="layerbox" aria-label="Map layers">
      <h2>Layers</h2>
      <h3>Flood</h3>
      <Check label="Depth in classes" checked={show.bands} onChange={set("bands")} />
      <Check label="Area the water reaches in 3 hours" checked={show.ahead} onChange={set("ahead")} />
      <h3>City</h3>
      <Check label="Roads and closures" checked={show.roads} onChange={set("roads")} />
      <Check label="Buildings" checked={show.buildings} onChange={set("buildings")} />
      <Check label="Hospitals" checked={show.hospitals} onChange={set("hospitals")} />
      <Check label="Trees (illustrative)" checked={show.trees} onChange={set("trees")} />
      <h3>Map</h3>
      <Check label="Contours, every 2 m" checked={show.contours} onChange={set("contours")} />
      <Check label="Kilometre grid" checked={show.grid} onChange={set("grid")} />
      <Check label="Rain at this hour" checked={show.weather} onChange={set("weather")} />
      <Legend bands={show.bands} />
      <p className="hint" style={{ marginTop: 10 }}>Trees stand where the satellite image is green. Closures are drawn from the depth every 30 m. River stage {state.stage.toFixed(2)} m.</p>
    </section>
  );
}
function Legend({ bands }: { bands: boolean }) {
  const day = useDay();
  const rows: [string, string][] = [[day ? "#5e5647" : "#c3d0d6", "Road, dry"], [day ? "#0f76a3" : "#38bbea", "Water on the road, up to 0.5 m"], [day ? "#cc2233" : "#fa4c53", "Closed to trucks, more than 0.5 m"]];
  if (bands) rows.push([day ? "#b8d4e4" : "#8ab8cb", "Water below 0.5 m"], [day ? "#7db4d2" : "#2a86ab", "0.5 to 1 m"], [day ? "#48809f" : "#18597a", "1 to 2 m"], [day ? "#1c5480" : "#0a3550", "Deeper than 2 m"]);
  return <><h3>Colours</h3><ul>{rows.map(([c, l]) => <li key={l} className="check" style={{ cursor: "default" }}><i style={{ background: c, outline: "1px solid var(--edge)" }} />{l}</li>)}</ul></>;
}

function Scale({ mpp }: { mpp: number }) {
  const want = mpp * 90, p = Math.pow(10, Math.floor(Math.log10(Math.max(want, 1)))), len = [1, 2, 5, 10].map((k) => k * p).filter((v) => v <= want * 1.05).pop() ?? p;
  return <span className="scale"><i style={{ width: Math.min(140, len / Math.max(mpp, 0.01)) }} />{len >= 1000 ? `${len / 1000} km` : `${len} m`}</span>;
}

export function Stage({ api, hour, stage, big, setBig, onPin, onPick, onCancelPick, setFollowing }: { api: React.RefObject<MapApi>; hour: number; stage: number; big: boolean; setBig: (v: boolean) => void;
  onPin: (id: string) => void; onPick: (x: number, y: number) => void; onCancelPick: () => void; setFollowing: (k: string | null) => void }) {
  const app = useApp(), { world, grid, city, state, detections, layers, picking, following } = app;
  const [prefs, setPrefs] = usePrefs(), day = useDay(), motion = useMotion(), pins = usePins(), beacons = useBeacons();
  const host = useRef<HTMLDivElement>(null), els = useRef(new Map<string, HTMLButtonElement>());
  const [failed, setFailed] = useState(false), [probe, setProbe] = useState<Probe | null>(null), [view, setView] = useState({ bearing: 0, metresPerPixel: 5 }), [open, setOpen] = useState(false);

  useEffect(() => {
    let s: MapScene;
    try { s = new MapScene(host.current!, world, grid, city); } catch { setFailed(true); return; }
    api.current.scene = s;
    s.onProbe = setProbe;
    s.onView = (v) => { setView(v); setFollowing(v.following); };
    if (process.env.NODE_ENV !== "production" || location.hash === "#probe") (window as unknown as { __map: MapScene }).__map = s;
    return () => { s.dispose(); api.current.scene = null; };
    // The world never changes during a session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const scene = () => api.current.scene;

  useEffect(() => { scene()?.setPalette(day ? "day" : "night"); }, [day]);
  useEffect(() => { scene()?.setMotion(motion); }, [motion]);
  useEffect(() => { scene()?.setFlat(prefs.flat); }, [prefs.flat]);
  useEffect(() => { scene()?.setShow(prefs.show); }, [prefs.show]);
  useEffect(() => { scene()?.setStage(stage); }, [stage]);
  const rain = state.rain[Math.round(hour)] ?? 0;
  useEffect(() => { scene()?.setRain(rain); }, [rain]);
  const later = state.stages[Math.min(state.stages.length - 1, Math.ceil(hour + 3))] ?? 0;
  useEffect(() => { scene()?.setAhead(later); }, [later]);
  useEffect(() => { void scene()?.setOverlay(layers.overlay); }, [layers.overlay]);
  useEffect(() => { scene()?.setRoutes(layers.routes); }, [layers.routes]);
  useEffect(() => { const s = layers.survey; scene()?.setSurvey(s?.area ?? null, s?.sim?.strips, s?.alt); }, [layers.survey]);
  const doubt = useMemo(() => detections.filter((d) => d.status === "pending" && d.x !== null && d.radius95).map((d) => ({ x: d.x!, y: d.y!, r: d.radius95!, color: day ? "#b93e0a" : "#ff6a2b" })), [detections, day]);
  useEffect(() => { scene()?.setRings([...doubt, ...layers.rings]); }, [doubt, layers.rings]);
  const swaths = app.missions;
  useEffect(() => {
    if (layers.replay) { scene()?.setUnits(layers.replay.units, true); return; }
    const swath = (id: number) => { const p = swaths.find((m) => m.id === id)?.plan; return p?.kind === "survey" ? p.swath : undefined; };
    const units: Unit[] = [
      ...state.drones.map((d) => ({ key: `drone-${d.mission}-${d.id}`, kind: "drone" as const, x: d.x, y: d.y, alt: d.alt, state: d.state, swath: swath(d.mission) })),
      ...fan(state.teams.map((t) => ({ key: `team-${t.id}`, kind: t.mode, x: t.x, y: t.y, alt: 0, state: t.state })))];
    scene()?.setUnits(units);
  }, [state.drones, state.teams, layers.replay, swaths]);
  useEffect(() => {
    scene()?.setMarkers(pins.flatMap((m): Marker[] => { const el = els.current.get(m.id); return el ? [{ id: m.id, x: m.x, y: m.y, alt: m.alt, el, solid: m.solid }] : []; }));
  }, [pins]);
  useEffect(() => { const s = scene(); if (s) s.onPick = picking ? onPick : null; }, [picking, onPick]);

  useEffect(() => { scene()?.setBeacons(beacons); }, [beacons]);
  // After the settings above, and before the page beside the map says where to look.
  useEffect(() => { scene()?.arrive(); }, []);

  const keys = (e: React.KeyboardEvent) => {
    const s = scene();
    if (!s || e.target !== e.currentTarget || e.metaKey || e.ctrlKey) return;
    const go: Record<string, () => void> = {
      ArrowLeft: () => s.nudge(-1, 0), ArrowRight: () => s.nudge(1, 0), ArrowUp: () => s.nudge(0, 1), ArrowDown: () => s.nudge(0, -1),
      "+": () => s.nudge(0, 0, 0.8), "=": () => s.nudge(0, 0, 0.8), "-": () => s.nudge(0, 0, 1.25), Home: () => s.overview(),
    };
    if (go[e.key]) { e.preventDefault(); e.stopPropagation(); go[e.key]!(); }
  };
  const name = following ? pins.find((p) => p.id === following)?.text : null;

  return (
    <div className={`map ${picking ? "picking" : ""}`} ref={host} tabIndex={0} role="group" onKeyDown={keys} aria-label="Map of Vadodara. Arrow keys move, plus and minus zoom, Home shows everything.">
      <div className="pins">
        {pins.map((m) => (
          <button key={m.id} ref={(el) => { if (el) els.current.set(m.id, el); else els.current.delete(m.id); }} className={`pin ${m.cls} ${app.selected === m.id ? "sel" : ""}`} aria-label={m.label} title={m.label} onClick={() => onPin(m.id)}><span>{m.text}</span></button>))}
      </div>
      <div className="map-top">
        <span className="watermark">Simulation</span>
        {picking && <div className="pickbar" role="status"><span>{picking}</span><button className="btn small" onClick={onCancelPick}>Cancel</button></div>}
        {following && name && !picking && <div className="followbar">Following {name}<button className="square" aria-label="Stop following" onClick={() => scene()?.follow(null)}><Icon name="close" size={16} /></button></div>}
      </div>
      <div className="tools">
        <div className="set"><button className="square" aria-label="Map layers" title="Map layers" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="layers" /></button></div>
        <div className="set">
          <button className="square flat" aria-label={prefs.flat ? "Switch to the 3D view" : "Switch to the flat 2D view"} title="2D or 3D" onClick={() => setPrefs({ flat: !prefs.flat })}>{prefs.flat ? "3D" : "2D"}</button>
          <button className="square turn" aria-label="Turn the map north" title="North" disabled={prefs.flat} onClick={() => scene()?.north()}><span style={{ transform: `rotate(${view.bearing}rad)` }}><Icon name="north" /></span></button>
        </div>
        <div className="set">
          <button className="square zoom" aria-label="Zoom in" title="Zoom in" onClick={() => scene()?.nudge(0, 0, 0.7)}><Icon name="plus" /></button>
          <button className="square zoom" aria-label="Zoom out" title="Zoom out" onClick={() => scene()?.nudge(0, 0, 1.4)}><Icon name="minus" /></button>
          <button className="square" aria-label="Show the whole map" title="Whole map" onClick={() => scene()?.overview()}><Icon name="home" /></button>
        </div>
        <div className="set only-s"><button className="square" aria-label={big ? "Make the map smaller" : "Make the map bigger"} aria-pressed={big} onClick={() => setBig(!big)}><Icon name="expand" /></button></div>
      </div>
      {open && <LayerBox show={prefs.show} setShow={(show) => setPrefs({ show })} />}
      <div className="readout">
        <Scale mpp={view.metresPerPixel} />
        {probe && <span className="probe"><b>{gridRef(probe.x, probe.y, world.height)}</b> ground {probe.ground.toFixed(1)} m, {probe.depth > 0 ? <><b>water {probe.depth.toFixed(1)} m</b></> : "dry"}{probe.ahead > probe.depth + 0.04 && `, ${probe.ahead.toFixed(1)} m in 3 h`}</span>}
      </div>
      {failed && <div className="map-fail" role="alert"><p>This browser cannot show the 3D map because WebGL is off. Every page still works, and positions are given as grid squares.</p></div>}
      <p className="credit">© OpenStreetMap contributors (ODbL). Copernicus DEM and Sentinel-2, ESA. Heights shown at 2.5 times.</p>
    </div>
  );
}

/** Teams parked at the same station would stand inside each other. */
function fan(units: Unit[]): Unit[] {
  const at = new Map<string, number>();
  return units.map((u) => { const k = `${Math.round(u.x / 5)},${Math.round(u.y / 5)}`, n = at.get(k) ?? 0; at.set(k, n + 1); return n ? { ...u, x: u.x + n * 14, y: u.y - n * 8 } : u; });
}
