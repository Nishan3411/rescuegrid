"use client";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, buffer, get, send } from "@/lib/api";
import { Ctx, NO_LAYERS, type Ask, type MapLayers, type Notice, type Shared } from "@/lib/context";
import { stageAt } from "@/lib/flood";
import { PAGES, pageAt } from "@/lib/nav";
import { paint, usePrefs } from "@/lib/prefs";
import type { City, Clip, Detection, Grid, Incident, Me, Message, Mission, State, Team, Tick, World } from "@/lib/types";
import { Login } from "./Login";
import { Mark } from "./icons";
import { Commands } from "./shell/Commands";
import { Rail, TabBar } from "./shell/Rail";
import { Stage, type MapApi } from "./shell/Stage";
import { TimeBar } from "./shell/TimeBar";
import { TopBar } from "./shell/TopBar";
import { Modal } from "./ui";

interface Static { world: World; city: City; grid: Grid }
interface Data { state: State; clips: Clip[]; detections: Detection[]; incidents: Incident[]; missions: Mission[]; teams: Team[]; messages: Message[] }
type LiveMessage = Tick | { type: "clip"; id: number; progress: number } | { type: "alert"; level: string; text: string } | { type: "refresh"; what: string };

async function loadStatic(): Promise<Static> {
  const [world, city, raw] = await Promise.all([get<World>("/api/world"), get<City>("/api/world/city.json"), buffer("/api/world/grid.bin")]);
  const n = world.rows * world.cols, f = new Float32Array(raw);
  return { world, city, grid: { ground: f.subarray(0, n), hand: f.subarray(n, 2 * n), fill: f.subarray(2 * n, 3 * n), riverZ: f.subarray(3 * n, 4 * n) } };
}
async function loadData(): Promise<Data> {
  const [state, clips, detections, incidents, missions, teams, messages] = await Promise.all([
    get<State>("/api/state"), get<Clip[]>("/api/clips"), get<Detection[]>("/api/detections"), get<Incident[]>("/api/incidents"), get<Mission[]>("/api/missions"), get<Team[]>("/api/teams"), get<Message[]>("/api/messages")]);
  return { state, clips, detections, incidents, missions, teams, messages };
}

function Boot({ text, error }: { text: string; error?: string }) {
  return (
    <main className="boot"><Mark size={44} /><h1>RescueGrid</h1>
      {error ? <><p role="alert">{error}</p><button className="btn" onClick={() => location.reload()}>Try again</button></> : <p role="status">{text}</p>}
    </main>
  );
}

/** Signs the person in, then keeps one map and one connection alive while pages change. */
export function Gate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null), [ready, setReady] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    paint();
    get<Me>("/api/me").then(setMe).catch((e: ApiError) => { if (e.status !== 401) setError(e.message); }).finally(() => setReady(true));
  }, []);
  if (!ready) return <Boot text="Opening RescueGrid" />;
  return me ? <Console me={me} onSignOut={() => setMe(null)}>{children}</Console> : <Login onSignIn={setMe} error={error} />;
}

function Console({ me, onSignOut, children }: { me: Me; onSignOut: () => void; children: ReactNode }) {
  const router = useRouter(), pathname = usePathname(), page = pageAt(pathname);
  const [prefs, setPrefs] = usePrefs();
  const [fixed, setFixed] = useState<Static | null>(null), [data, setData] = useState<Data | null>(null), [error, setError] = useState(""), [linked, setLinked] = useState(false);
  const [layers, setLayerState] = useState<MapLayers>(NO_LAYERS), [selected, setSelected] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Notice[]>([]), [notices, setNotices] = useState<Notice[]>([]);
  const [picking, setPicking] = useState<string | null>(null), [following, setFollowing] = useState<string | null>(null);
  const [question, setQuestion] = useState<(Ask & { done: (v: boolean) => void }) | null>(null);
  const [commands, setCommands] = useState<"search" | "keys" | null>(null), [panel, setPanel] = useState(true), [big, setBig] = useState(false);
  const pickDone = useRef<((p: [number, number] | null) => void) | null>(null), map = useRef<MapApi>({ scene: null }), main = useRef<HTMLElement>(null), seq = useRef(0), nextId = useRef(1), work = useRef<HTMLDivElement>(null);

  const tell = useCallback((tone: string, text: string) => {
    const n = { id: nextId.current++, tone, text, at: Date.now() };
    setToasts((t) => [...t.slice(-2), n]);
    setNotices((t) => [n, ...t].slice(0, 60));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== n.id)), tone === "bad" ? 9000 : 5000);
  }, []);

  // Only the newest reload may write, so slow responses never undo fresh data.
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const d = await loadData();
      if (mine === seq.current) { setData(d); setError(""); }
    } catch (e) {
      if ((e as ApiError).status === 401) onSignOut();
      else if (mine === seq.current) setError((e as Error).message);
    }
  }, [onSignOut]);

  useEffect(() => { loadStatic().then(setFixed).catch((e: Error) => setError(e.message)); void reload(); }, [reload]);
  useEffect(() => {
    let ws: WebSocket | null = null, timer = 0, closed = false, wait = 1000, pending = 0;
    const open = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      ws.onopen = () => { setLinked(true); wait = 1000; void reload(); };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data as string) as LiveMessage;
        if (m.type === "tick") setData((d) => d && { ...d, state: { ...d.state, ...m } });
        else if (m.type === "clip") setData((d) => d && { ...d, clips: d.clips.map((c) => (c.id === m.id ? { ...c, status: "processing", progress: m.progress } : c)) });
        else if (m.type === "alert") tell(m.level, m.text);
        else { clearTimeout(pending); pending = window.setTimeout(() => void reload(), 120); }
      };
      ws.onclose = () => { setLinked(false); if (!closed) { timer = window.setTimeout(open, wait); wait = Math.min(wait * 2, 15000); } };
    };
    open();
    return () => { closed = true; clearTimeout(timer); clearTimeout(pending); ws?.close(); };
  }, [reload, tell]);

  // Priorities and depths depend on the clock, so refresh them as it runs.
  const running = data?.state.running;
  useEffect(() => { if (!running) return; const t = setInterval(() => void reload(), 5000); return () => clearInterval(t); }, [running, reload]);

  const act = useCallback(async (job: () => Promise<unknown>, done?: string) => {
    try { await job(); if (done) tell("good", done); await reload(); return true; } catch (e) { tell("bad", (e as Error).message); return false; }
  }, [reload, tell]);
  const ask = useCallback((q: Ask) => new Promise<boolean>((r) => setQuestion({ ...q, done: (v) => { setQuestion(null); r(v); } })), []);

  const endPick = useCallback((p: [number, number] | null) => { pickDone.current?.(p); pickDone.current = null; setPicking(null); }, []);
  const pick = useCallback((prompt: string) => {
    pickDone.current?.(null);
    setPicking(prompt);
    return new Promise<[number, number] | null>((r) => { pickDone.current = r; });
  }, []);

  const setLayers = useCallback((l: Partial<MapLayers>) => setLayerState((old) => ({ ...old, ...l })), []);
  const select = useCallback((id: string | null) => {
    setSelected(id);
    const u = new URL(location.href);
    if (id) u.searchParams.set("sel", id); else u.searchParams.delete("sel");
    history.replaceState(history.state, "", u);
  }, []);
  const path = useRef(pathname);
  useEffect(() => {
    if (path.current !== pathname) { path.current = pathname; setBig(false); endPick(null); main.current?.scrollTo(0, 0); }
    setSelected(new URLSearchParams(location.search).get("sel"));
  }, [pathname, endPick]);
  const go = useCallback((to: string, id?: string) => {
    if (pageAt(to).path === pageAt(location.pathname).path) select(id ?? null);
    else router.push(id ? `${to}?sel=${id}` : to);
  }, [router, select]);
  const focus = useCallback((x: number, y: number, d?: number) => map.current.scene?.focus(x, y, d), []);
  const frame = useCallback((p: [number, number][]) => { requestAnimationFrame(() => map.current.scene?.frame(p)); }, []);
  const follow = useCallback((k: string | null) => map.current.scene?.follow(k), []);
  const feed = useCallback((k: string, out: HTMLCanvasElement) => map.current.scene?.feed(k, out) ?? false, []);
  const signOut = useCallback(() => { void send("POST", "/api/logout").finally(onSignOut); }, [onSignOut]);
  const onPin = useCallback((id: string) => {
    const kind = id.split("-")[0];
    if (kind === "detection") go("/review/", id);
    else if (kind === "incident") go(["/registry/", "/priority/"].includes(pageAt(location.pathname).path) ? location.pathname : "/priority/", id);
    else if (kind === "team") { if (pageAt(location.pathname).path === "/allocation/") select(id); else follow(id); }
    else if (kind === "drone") follow(id);
  }, [go, follow, select]);
  const onPick = useCallback((x: number, y: number) => endPick([x, y]), [endPick]);

  useEffect(() => {
    let g = 0;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement, typing = t.closest("input:not([type=range]):not([type=checkbox]):not([type=radio]),textarea,select");
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCommands("search"); return; }
      if (e.key === "Escape" && picking) { endPick(null); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("[role=dialog]")) return;
      if (e.key === "/") { e.preventDefault(); setCommands("search"); }
      else if (e.key === "?") setCommands("keys");
      else if (e.key === "[") setPrefs({ rail: !prefs.rail });
      else if (e.key === "]") setPanel((v) => !v);
      else if (e.key === "g") g = Date.now();
      else if (Date.now() - g < 1200) {
        g = 0;
        const to = PAGE_KEYS.get(e.key);
        if (to) { e.preventDefault(); go(to); }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [picking, endPick, go, prefs.rail, setPrefs]);

  const shared = useMemo<Shared | null>(() => fixed && data && {
    me, can: (r) => me.rights.includes(r), ...fixed, ...data, linked, notices, act, ask, layers, setLayers, focus, frame, follow, following, feed, pick, picking, selected, select, go, signOut,
  }, [me, fixed, data, linked, notices, act, ask, layers, setLayers, focus, frame, follow, following, feed, pick, picking, selected, select, go, signOut]);

  useEffect(() => { document.title = `${page.name} | RescueGrid (simulation)`; }, [page.name]);
  if (!shared || !data) return <Boot text="Loading the map of Vadodara" error={error} />;
  const hour = layers.replay?.hour ?? layers.hour ?? data.state.hour, stage = Math.abs(hour - data.state.hour) < 1e-6 ? data.state.stage : stageAt(data.state.stages, hour);
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => { const b = work.current!.getBoundingClientRect(); setPrefs({ panel: Math.round(Math.min(640, Math.max(340, b.right - m.clientX))) }); }, el = e.currentTarget;
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  return (
    <Ctx.Provider value={shared}>
      <a className="skip" href="#content">Skip to the page</a>
      <div className="app" data-rail={prefs.rail ? "open" : "closed"}>
        <TopBar onSearch={() => setCommands("search")} onKeys={() => setCommands("keys")} />
        <Rail />
        <div className="work" ref={work} data-mode={page.mode} data-panel={panel ? "open" : "closed"} data-big={big ? "yes" : "no"} style={{ "--panel-w": `${prefs.panel}px` } as React.CSSProperties}>
          <div className="stage">
            <Stage api={map} hour={hour} stage={stage} big={big} setBig={setBig} onPin={onPin} onPick={onPick} onCancelPick={() => endPick(null)} setFollowing={setFollowing} />
            {page.mode === "map" && <TimeBar />}
          </div>
          <div className="grip" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Panel width" aria-valuemin={340} aria-valuemax={640} aria-valuenow={prefs.panel} onPointerDown={drag}
            onKeyDown={(e) => { const d = { ArrowLeft: 20, ArrowRight: -20 }[e.key]; if (d) { e.preventDefault(); setPrefs({ panel: Math.min(640, Math.max(340, prefs.panel + d)) }); } }} />
          <main className="panel" id="content" ref={main} tabIndex={-1}>
            {error && <p className="note danger" role="alert" style={{ marginBottom: 16 }}>{error} <button className="link" onClick={() => void reload()}>Try again</button></p>}
            <Clean key={pathname} setLayers={setLayers}>{children}</Clean>
          </main>
        </div>
        <TabBar onMore={() => setCommands("search")} />
      </div>
      {commands && <Commands mode={commands} onClose={() => setCommands(null)} togglePanel={() => setPanel((v) => !v)} />}
      {question && <Modal label={question.title} className="box" onClose={() => question.done(false)}><h2>{question.title}</h2><p className="soft">{question.text}</p>
        <p className="btns"><button className="btn" data-first onClick={() => question.done(false)}>Cancel</button><button className={`btn ${question.danger ? "danger" : "go"}`} onClick={() => question.done(true)}>{question.yes}</button></p></Modal>}
      <div className="toasts" role="log" aria-live="polite">{toasts.map((t) => <p key={t.id} className={`toast ${t.tone}`}>{t.text}</p>)}</div>
    </Ctx.Provider>
  );
}

/** Removes what a page drew on the map when that page goes away. */
function Clean({ setLayers, children }: { setLayers: (l: Partial<MapLayers>) => void; children: ReactNode }) {
  useEffect(() => () => setLayers(NO_LAYERS), [setLayers]);
  return children;
}
const PAGE_KEYS = new Map(PAGES.map((p) => [p.key, p.path]));
