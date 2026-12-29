"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buffer, get, send } from "@/lib/api";
import { Ctx, NO_LAYERS, type MapLayers, type Shared } from "@/lib/context";
import { stageAt } from "@/lib/flood";
import type { City, Clip, Detection, Grid, Incident, Me, Mission, State, Team, Tick, World } from "@/lib/types";
import { MapView, type MapApi } from "./MapView";
import { Timeline } from "./Timeline";
import { FootagePanel } from "./panels/Footage";
import { ForecastPanel } from "./panels/Forecast";
import { MissionsPanel } from "./panels/Missions";
import { PriorityPanel } from "./panels/Priority";
import { RecordsPanel } from "./panels/Records";
import { RoutePanel } from "./panels/Route";
import { SatellitePanel } from "./panels/Satellite";
import { SituationPanel } from "./panels/Situation";
import { SurveyPanel } from "./panels/Survey";
import { VerifyPanel } from "./panels/Verify";

const PANELS = {
  situation: ["Situation", SituationPanel], footage: ["Footage", FootagePanel], verify: ["Verify", VerifyPanel],
  priority: ["Priorities", PriorityPanel], missions: ["Missions", MissionsPanel], survey: ["Drones", SurveyPanel],
  route: ["Routes", RoutePanel], satellite: ["Satellite", SatellitePanel], forecast: ["Forecast", ForecastPanel], records: ["Records", RecordsPanel],
} as const;
type PanelId = keyof typeof PANELS;

interface Static { world: World; city: City; grid: Grid }
interface Data { state: State; clips: Clip[]; detections: Detection[]; incidents: Incident[]; missions: Mission[]; teams: Team[] }
type LiveMessage = Tick | { type: "clip"; id: number; progress: number } | { type: "alert"; level: string; text: string } | { type: "refresh"; what: string };
interface Toast { id: number; tone: string; text: string }

async function loadStatic(): Promise<Static> {
  const [world, city, raw] = await Promise.all([get<World>("/api/world"), get<City>("/api/world/city.json"), buffer("/api/world/grid.bin")]);
  const n = world.rows * world.cols, f = new Float32Array(raw);
  return { world, city, grid: { ground: f.subarray(0, n), hand: f.subarray(n, 2 * n), fill: f.subarray(2 * n, 3 * n), riverZ: f.subarray(3 * n, 4 * n) } };
}
async function loadData(): Promise<Data> {
  const [state, clips, detections, incidents, missions, teams] = await Promise.all([
    get<State>("/api/state"), get<Clip[]>("/api/clips"), get<Detection[]>("/api/detections"), get<Incident[]>("/api/incidents"),
    get<Mission[]>("/api/missions"), get<Team[]>("/api/teams")]);
  return { state, clips, detections, incidents, missions, teams };
}

export function App({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [fixed, setFixed] = useState<Static | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [linked, setLinked] = useState(false);
  const [panel, setPanel] = useState<PanelId>("situation");
  const [layers, setLayerState] = useState<MapLayers>(NO_LAYERS);
  const [selected, select] = useState<string | null>(null);
  const [viewHour, setViewHour] = useState<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [picking, setPicking] = useState<string | null>(null);
  const pickDone = useRef<((p: [number, number] | null) => void) | null>(null);
  const map = useRef<MapApi | null>(null);
  const seq = useRef(0);
  const nextToast = useRef(1);

  const toast = useCallback((tone: string, text: string) => {
    const id = nextToast.current++;
    setToasts((t) => [...t.slice(-3), { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "bad" ? 9000 : 5000);
  }, []);

  // Only the newest reload may write, so slow responses never undo fresh data.
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const d = await loadData();
      if (mine === seq.current) { setData(d); setError(""); }
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    loadStatic().then(setFixed).catch((e: Error) => setError(e.message));
    void reload();
  }, [reload]);

  useEffect(() => {
    let ws: WebSocket | null = null, timer = 0, closed = false, wait = 1000, pending = 0;
    const open = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      ws.onopen = () => { setLinked(true); wait = 1000; void reload(); };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data as string) as LiveMessage;
        if (m.type === "tick") setData((d) => d && { ...d, state: { ...d.state, ...m } });
        else if (m.type === "clip") {
          setData((d) => d && { ...d, clips: d.clips.map((c) => (c.id === m.id ? { ...c, status: "processing", progress: m.progress } : c)) });
        } else if (m.type === "alert") toast(m.level === "warning" ? "warn" : m.level, m.text);
        else { clearTimeout(pending); pending = window.setTimeout(() => void reload(), 120); }
      };
      ws.onclose = () => { setLinked(false); if (!closed) { timer = window.setTimeout(open, wait); wait = Math.min(wait * 2, 15000); } };
    };
    open();
    return () => { closed = true; clearTimeout(timer); clearTimeout(pending); ws?.close(); };
  }, [reload, toast]);

  // Priorities and depths depend on the clock, so refresh them as it runs.
  const running = data?.state.running;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void reload(), 5000);
    return () => clearInterval(t);
  }, [running, reload]);

  const act = useCallback(async (job: () => Promise<unknown>, done?: string) => {
    try {
      await job();
      if (done) toast("good", done);
      await reload();
      return true;
    } catch (e) {
      toast("bad", (e as Error).message);
      return false;
    }
  }, [reload, toast]);

  const endPick = useCallback((p: [number, number] | null) => {
    pickDone.current?.(p);
    pickDone.current = null;
    setPicking(null);
  }, []);
  const pick = useCallback((prompt: string) => {
    pickDone.current?.(null);
    setPicking(prompt);
    return new Promise<[number, number] | null>((r) => { pickDone.current = r; });
  }, []);
  useEffect(() => {
    if (!picking) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") endPick(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [picking, endPick]);

  const setLayers = useCallback((l: Partial<MapLayers>) => setLayerState((old) => ({ ...old, ...l })), []);
  const open = useCallback((id: string) => { setPanel(id as PanelId); setLayerState(NO_LAYERS); endPick(null); }, [endPick]);
  const focus = useCallback((x: number, y: number, d?: number) => map.current?.focus(x, y, d), []);
  const onSelect = useCallback((id: string) => {
    select(id);
    const kind = id.split("-")[0];
    if (kind === "detection") open("verify");
    else if (kind === "incident") open("priority");
    else if (kind === "team") open("situation");
  }, [open]);

  const shared = useMemo<Shared | null>(() => fixed && data && {
    me, can: (r) => me.rights.includes(r), world: fixed.world, grid: fixed.grid, ...data, act, setLayers, focus, pick, picking, selected, select, open,
  }, [me, fixed, data, act, setLayers, focus, pick, picking, selected, open]);

  if (!shared || !fixed || !data) {
    return <main className="boot">{error ? <><p role="alert">{error}</p><button className="btn" onClick={() => location.reload()}>Try again</button></>
      : <p role="status">Loading the map of Vadodara</p>}</main>;
  }
  const hour = viewHour ?? data.state.hour, stage = stageAt(data.state.stages, hour);
  const [title, Panel] = PANELS[panel];
  const badge: Partial<Record<PanelId, number>> = {
    verify: data.detections.filter((d) => d.status === "pending").length,
    missions: data.missions.filter((m) => m.status === "pending").length,
  };

  return (
    <Ctx.Provider value={shared}>
      <a className="skip" href="#panel">Skip to panel</a>
      <div className="app">
        <header className="top">
          <h1>RescueGrid</h1>
          <p className="sim-tag">Simulation</p>
          <p className="sim-text">Exercise data. Never use for real rescue decisions.</p>
          <p className={`link ${linked ? "" : "down"}`} role="status">{linked ? "Live" : "Reconnecting"}</p>
          <p className="who">{me.username}{me.username !== me.role && ` (${me.role})`}</p>
          <button className="btn small quiet" onClick={() => void send("POST", "/api/logout").finally(onSignOut)}>Sign out</button>
        </header>
        <nav className="nav" aria-label="Panels">
          {(Object.keys(PANELS) as PanelId[]).map((id) => (
            <button key={id} aria-current={panel === id ? "page" : undefined} onClick={() => open(id)}>
              {PANELS[id][0]}{badge[id] ? <span className="count" aria-label={`${badge[id]} waiting`}>{badge[id]}</span> : null}
            </button>
          ))}
        </nav>
        <main className="stage">
          <MapView world={fixed.world} grid={fixed.grid} city={fixed.city} stage={stage} live={data.state} incidents={data.incidents}
            detections={data.detections} layers={layers} selected={selected} onSelect={onSelect} picking={picking}
            onPick={(x, y) => endPick([x, y])} onCancelPick={() => endPick(null)} apiRef={map} />
          <Timeline world={fixed.world} state={data.state} hour={hour} canSet={shared.can("plan")} busy={false}
            onHour={setViewHour} onClock={(c) => void act(() => send("POST", "/api/clock", c)).then((ok) => { if (ok && c.hour !== undefined) setViewHour(null); })} />
        </main>
        <aside className="panel" id="panel" tabIndex={-1} aria-label={title}>
          <h2>{title}</h2>
          {error && <p className="notice bad" role="alert">{error}</p>}
          <Panel key={panel} />
        </aside>
      </div>
      <div className="toasts" role="log" aria-live="polite">{toasts.map((t) => <p key={t.id} className={`toast ${t.tone}`}>{t.text}</p>)}</div>
    </Ctx.Provider>
  );
}
