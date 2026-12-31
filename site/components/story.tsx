"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { clock, gridRef } from "@/lib/format";
import type { Label, Readout, Scene } from "~/scene/scene";
import { BASE, data } from "./repo";

const LAST = 7, LABELS = 16, first = data.found[0]!;
const STAGES: { title: string; text: ReactNode; more?: ReactNode }[] = [
  { title: "Vadodara, before the rain.", text: `A satellite picture from 8 October 2024, laid over real terrain. ${data.flood.buildingsAll.toLocaleString("en")} buildings and ${Math.round(data.flood.roads)} km of roads come from OpenStreetMap.` },
  { title: "Then the river rises.", text: "Water spreads only where it can connect to the river. On the red roads it is too deep for a truck. How high it rises is a setting of the scenario, not a forecast." },
  { title: "Drones fly the search.", text: `Three of them cover 700 by 560 metres in ${Math.round(data.search.seconds / 60)} minutes, and stay at least ${Math.floor(data.search.apart)} metres apart. The flight was simulated before anyone could approve it.` },
  { title: "The model sees people.", text: "Each box is a guess with a score. Each circle is where that person could be standing. A guess sends nobody anywhere." },
  { title: "An operator looks.", text: "Only a person can turn a guess into someone who needs help. They confirm it, reject it, or say it is somebody already counted.", more: "card" },
  { title: "Someone else signs.", text: `${data.plan.title}, then on to ${data.plan.to}. The route takes ${data.plan.minutes} minutes, ${(data.plan.wet / 1000).toFixed(1)} km of it through water. It stays orange until a second person approves exactly this plan.`, more: "sign" },
  { title: "Now everyone sees the same city.", text: "Water, roads, teams, drones and people on one map, live or played back." },
];
/** The hour of the scenario at which the rising river reaches a height. */
const hourOf = (stage: number) => { for (let h = 1; h < data.stages.length; h++) if (data.stages[h]! >= stage) { const a = data.stages[h - 1]!, b = data.stages[h]!; return h - 1 + Math.max(0, (stage - a) / Math.max(1e-6, b - a)); } return data.stages.length - 1; };

export function Story() {
  const root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), names = useRef<HTMLDivElement>(null), hud = useRef<HTMLDListElement>(null), gauge = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"wait" | "live" | "none">("wait");
  const [here, setHere] = useState(0), [sure, setSure] = useState(false), [signed, setSigned] = useState(false);

  useEffect(() => {
    const box = root.current!, cv = canvas.current!, calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let gone = false, visible = true, scene: Scene | undefined, count = 0;
    const progress = () => { const r = box.getBoundingClientRect(); return Math.max(0, Math.min(1, -r.top / Math.max(1, r.height - innerHeight))) * LAST; };
    const update = () => { const p = progress(); setHere(Math.round(p)); if (!scene) { setSure(p > 5.06); setSigned(p > 6.42); } scene?.set(p); };
    const run = () => scene?.run(visible && !document.hidden);
    const write = (labels: Label[], r: Readout) => {
      setSure(r.s > 5.06);
      setSigned(r.s > 6.42);
      gauge.current?.style.setProperty("--level", (r.stage / 8).toFixed(4));
      const cells = hud.current?.querySelectorAll("dd");
      if (cells && count++ % 4 === 0) {
        const dry = r.s > 0.72 && r.s < 1.3, c = clock(data.world.start, hourOf(r.stage));
        [dry ? "8 Oct, dry" : `${c.day}, ${c.time}`, `${r.stage.toFixed(1)} m`, r.up > 950 ? `${(r.up / 1000).toFixed(1)} km` : `${Math.round(r.up)} m`, gridRef(r.east, r.north, data.world.height)].forEach((t, i) => { if (cells[i]!.textContent !== t) cells[i]!.textContent = t; });
      }
      const pool = names.current?.children;
      if (!pool) return;
      for (let i = 0; i < pool.length; i++) {
        const e = pool[i] as HTMLElement, l = labels[i];
        if (!l) { if (e.style.visibility !== "hidden") e.style.visibility = "hidden"; continue; }
        if (e.firstChild!.textContent !== l.text) e.firstChild!.textContent = l.text;
        if (e.className !== l.kind) e.className = l.kind;
        const boxed = l.kind === "guess" || l.kind === "sure";
        e.style.visibility = "visible";
        e.style.opacity = Math.min(1, l.show).toFixed(2);
        e.style.width = boxed ? `${l.w.toFixed(1)}px` : "";
        e.style.height = boxed ? `${l.h.toFixed(1)}px` : "";
        e.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, ${boxed ? "-50%" : "calc(-100% - 22px)"})`;
      }
    };
    const start = async () => {
      try {
        if (!document.createElement("canvas").getContext("webgl2")) throw new Error("no WebGL");
        const { createScene } = await import("~/scene/scene");
        if (gone) return;
        const made = await createScene(cv, data, { still: calm, small: innerWidth < 760, base: BASE, onReady: () => setMode("live"), onFrame: write });
        if (gone) return made.dispose();
        scene = made;
        made.resize();
        made.set(progress(), true);
        run();
      } catch (e) {
        if (process.env.NODE_ENV !== "production") console.warn(e);
        if (!gone) setMode("none");
      }
    };
    const idle = "requestIdleCallback" in window ? requestIdleCallback(() => void start(), { timeout: 1200 }) : setTimeout(() => void start(), 200);
    const seen = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; run(); }, { rootMargin: "80px" });
    seen.observe(box);
    const size = new ResizeObserver(() => { scene?.resize(); update(); });
    size.observe(cv);
    const move = (e: PointerEvent) => { if (e.pointerType === "mouse") scene?.pointer((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); };
    const lost = (e: Event) => { e.preventDefault(); setMode("none"); scene?.run(false); };
    addEventListener("scroll", update, { passive: true });
    addEventListener("pointermove", move, { passive: true });
    document.addEventListener("visibilitychange", run);
    cv.addEventListener("webglcontextlost", lost);
    update();
    return () => {
      gone = true;
      if ("cancelIdleCallback" in window) cancelIdleCallback(idle as number);
      else clearTimeout(idle);
      seen.disconnect();
      size.disconnect();
      removeEventListener("scroll", update);
      removeEventListener("pointermove", move);
      document.removeEventListener("visibilitychange", run);
      cv.removeEventListener("webglcontextlost", lost);
      scene?.dispose();
    };
  }, []);

  const more = (kind: ReactNode) => kind === "card" ? (
    <figure className="look" data-sure={sure || undefined}>
      <img src={`${BASE}/find/1.webp`} width={320} height={320} alt="A cut-out of a person pasted onto a computer-made flooded roof, as the drone saw them." loading="lazy" />
      <figcaption><b>{sure ? "Confirmed by an operator" : "Waiting for an operator"}</b><span>Score {first.score.toFixed(2)}, seen in {first.frames} pictures</span><span>Within {first.r} m, water {first.water} m deep</span><span>From a synthetic clip</span></figcaption>
    </figure>
  ) : kind === "sign" ? <p className="signed" data-ok={signed || undefined}>{signed ? "Approved by a second person" : "Waiting for a second person"}</p> : null;

  return (
    <div className="story" ref={root} id="top" data-story data-mode={mode} data-here={here}>
      <div className="stage">
        {mode === "none" && <img className="poster" src={`${BASE}/poster.webp`} alt="A search drone over a flooded street at dusk. Water stands between the houses and rain is falling." />}
        <canvas ref={canvas} aria-hidden="true" />
        <i className="shade" />
        <div className="names-3d" ref={names} aria-hidden="true">{Array.from({ length: LABELS }, (_, i) => <span key={i}><b>{" "}</b></span>)}</div>
        <div className="staff" ref={gauge} aria-hidden="true"><i />{[8, 6, 4, 2, 0].map((m) => <b key={m}>{m}</b>)}</div>
        <dl className="readout" ref={hud} aria-hidden="true">{["Scenario", "River", "Eye height", "Square"].map((t) => <div key={t}><dt>{t}</dt><dd>–</dd></div>)}</dl>
      </div>
      <section className="chapter hero">
        <h1>See the situation. Coordinate the response.</h1>
        <div>
          <p className="lede">RescueGrid turns drone footage of a flooded city into rescue missions that two people have agreed to. Every flood, flight and rescue here is simulated.</p>
          <p className="after"><a className="btn go" href="#find">Check twelve pictures</a><a className="btn" href="#run">Run it yourself</a></p>
        </div>
      </section>
      {STAGES.map((s, i) => <section className="chapter" key={s.title} data-off={(mode === "live" && here !== i + 1) || undefined}><div><h2>{s.title}</h2><p>{s.text}</p>{more(s.more)}</div></section>)}
    </div>
  );
}
