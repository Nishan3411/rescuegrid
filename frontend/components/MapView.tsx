"use client";
import { useEffect, useRef, useState } from "react";
import type { MapLayers } from "@/lib/context";
import type { Marker } from "@/lib/scene";
import { MapScene } from "@/lib/scene";
import type { City, Detection, Grid, Incident, State, World } from "@/lib/types";

export interface MapApi { focus: (x: number, y: number, d?: number) => void }
interface Props {
  world: World; grid: Grid; city: City; stage: number; live: State; incidents: Incident[]; detections: Detection[]; layers: MapLayers;
  selected: string | null; onSelect: (id: string) => void; picking: string | null; onPick: (x: number, y: number) => void;
  onCancelPick: () => void; apiRef: React.RefObject<MapApi | null>;
}
interface Pin { id: string; x: number; y: number; alt?: number; cls: string; text: string; label: string; dx?: number }

function pins(p: Props): Pin[] {
  const out: Pin[] = [];
  for (const d of p.detections) {
    if (d.status === "pending" && d.x !== null && d.y !== null) {
      out.push({ id: `detection-${d.id}`, x: d.x, y: d.y, cls: "det", text: "?", label: `Unverified detection ${d.id}, model score ${d.score.toFixed(2)}` });
    }
  }
  for (const i of p.incidents) {
    if (i.status === "closed" || i.status === "delivered" || i.status === "on_board") continue;
    out.push({ id: `incident-${i.id}`, x: i.x, y: i.y, cls: `inc ${i.priority.score >= 60 ? "high" : i.priority.score >= 40 ? "mid" : "low"}`,
      text: String(i.people), label: `Incident ${i.id}, priority ${i.priority.score}, ${i.people} people` });
  }
  for (const t of p.live.teams) {
    out.push({ id: `team-${t.id}`, x: t.x, y: t.y, cls: `team ${t.mode}${t.held ? " held" : ""}`, text: t.name.replace("Truck ", "T").replace("Boat ", "B"),
      label: `${t.name}, ${t.state}${t.source === "mqtt" ? ", position from MQTT" : ", simulated position"}` });
  }
  for (const d of p.live.drones) {
    out.push({ id: `drone-${d.mission}-${d.id}`, x: d.x, y: d.y, alt: d.alt, cls: "drone", text: d.id, label: `Drone ${d.id}, ${d.state}, battery ${Math.round(d.battery)} percent, simulated` });
  }
  for (const [k, q] of p.layers.points.entries()) out.push({ id: `point-${k}`, x: q.x, y: q.y, cls: "point", text: q.label, label: `Point ${q.label}` });
  // Teams parked at the same base would hide each other, so fan them out.
  const parked = Map.groupBy(out.filter((m) => m.cls.startsWith("team")), (m) => `${Math.round(m.x / 5)},${Math.round(m.y / 5)}`);
  for (const group of parked.values()) group.forEach((m, i) => { m.dx = (i - (group.length - 1) / 2) * 31; });
  return out;
}

export function MapView(p: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<MapScene | null>(null);
  const els = useRef(new Map<string, HTMLButtonElement>());
  const [failed, setFailed] = useState(false);
  const list = pins(p);

  useEffect(() => {
    try {
      scene.current = new MapScene(host.current!, p.world, p.grid, p.city);
    } catch {
      setFailed(true);
      return;
    }
    p.apiRef.current = { focus: (x, y, d) => scene.current?.focus(x, y, d) };
    return () => { scene.current?.dispose(); scene.current = null; };
    // The world never changes during a session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { scene.current?.setStage(p.stage); }, [p.stage]);
  useEffect(() => { void scene.current?.setOverlay(p.layers.overlay); }, [p.layers.overlay]);
  useEffect(() => { scene.current?.setRoutes(p.layers.routes); }, [p.layers.routes, p.stage]);
  useEffect(() => {
    const s = p.layers.survey;
    scene.current?.setSurvey(s?.area ?? null, s?.sim?.strips, s?.alt);
  }, [p.layers.survey]);
  useEffect(() => {
    scene.current?.setRings(p.detections.filter((d) => d.status === "pending" && d.x !== null && d.radius95)
      .map((d) => ({ x: d.x!, y: d.y!, r: d.radius95!, color: "#c4441c" })));
  }, [p.detections]);
  useEffect(() => {
    scene.current?.setMarkers(list.flatMap((m): Marker[] => {
      const el = els.current.get(m.id);
      return el ? [{ id: m.id, x: m.x, y: m.y, alt: m.alt, el }] : [];
    }));
  });
  useEffect(() => { if (scene.current) scene.current.onPick = p.picking ? p.onPick : null; }, [p.picking, p.onPick]);

  const keys = (e: React.KeyboardEvent) => {
    const s = scene.current;
    if (!s || e.target !== e.currentTarget) return;
    const go: Record<string, () => void> = {
      ArrowLeft: () => s.nudge(-1, 0), ArrowRight: () => s.nudge(1, 0), ArrowUp: () => s.nudge(0, 1), ArrowDown: () => s.nudge(0, -1),
      "+": () => s.nudge(0, 0, 0.8), "=": () => s.nudge(0, 0, 0.8), "-": () => s.nudge(0, 0, 1.25),
    };
    if (go[e.key]) { e.preventDefault(); go[e.key]!(); }
  };

  return (
    <div className={`map ${p.picking ? "picking" : ""}`} ref={host} tabIndex={0} role="group" onKeyDown={keys}
      aria-label="3D map of Vadodara. Arrow keys move the view, plus and minus zoom.">
      <div className="pins">
        {list.map((m) => (
          <button key={m.id} ref={(el) => { if (el) els.current.set(m.id, el); else els.current.delete(m.id); }} className={`pin ${m.cls} ${p.selected === m.id ? "sel" : ""}`}
            aria-label={m.label} title={m.label} onClick={() => p.onSelect(m.id)}><span style={m.dx ? { "--dx": `${m.dx}px` } as React.CSSProperties : undefined}>{m.text}</span></button>
        ))}
      </div>
      <p className="map-sim" aria-hidden="true">Simulation</p>
      <div className="map-tools">
        <button className="btn small" onClick={() => scene.current?.view("overview")}>Overview</button>
        <button className="btn small" onClick={() => scene.current?.view("top")}>Top view</button>
      </div>
      {p.picking && <div className="pick" role="status"><span>{p.picking}</span><button className="btn small" onClick={p.onCancelPick}>Cancel</button></div>}
      {failed && <div className="map-fail" role="alert"><p>This browser cannot show the 3D map because WebGL is off. Every panel still works.</p></div>}
      <p className="credit">© OpenStreetMap contributors (ODbL) · Copernicus DEM © DLR/Airbus · heights shown at 2.5×</p>
    </div>
  );
}
