"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { minutes } from "@/lib/format";
import type { Pt } from "@/lib/types";
import { spot, useSpace } from "@/components/space";
import { write } from "@/twin/stage";
import type { RiverSpace } from "~/scene/river";
import { useTwin } from "./near";
import { BASE, data } from "./repo";

const { width: W, height: H } = data.world, K = 5, PW = W / K, PH = H / K, F = data.flood, GOAL: Pt = [5232, 4716];
const px = (p: Pt): Pt => [p[0] / K, (H - p[1]) / K];
const between = (list: number[], m: number) => { const i = Math.min(list.length - 1, m / F.step), a = Math.floor(i), b = Math.min(list.length - 1, a + 1); return list[a]! + (list[b]! - list[a]!) * (i - a); };

/** The whole city as a block that fills with water. Without WebGL it is a flat map: every pixel knows at which river height it goes under. */
export function River() {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), twin = useTwin(box);
  const [stage, setStage] = useState(2.5), [photo, setPhoto] = useState<HTMLImageElement>();
  const near = !!twin, names = useRef<HTMLDivElement>(null);
  const { canvas: deep, space, depth, id } = useSpace<RiverSpace>(async (c, o) => { const m = await import("~/scene/river"); const made = await m.river(c, twin!, data, BASE, GOAL, { ...o, names: (l) => write(names.current?.children, l) }); return made; }, near ? "city" : "");
  useEffect(() => { if (!near || depth !== "flat") return; const i = new Image(); i.onload = () => setPhoto(i); i.src = `${BASE}/satellite.webp`; }, [near, depth]);

  const sheet = useMemo(() => {
    if (!twin || depth !== "flat") return null;
    const { rows, cols, cell } = data.world, fill = new Float32Array(PW * PH), hand = new Float32Array(PW * PH), g = twin.grid;
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
      const u = Math.min(cols - 1.001, Math.max(0, (x * K) / cell - 0.5)), v = Math.min(rows - 1.001, Math.max(0, (y * K) / cell - 0.5)), c = Math.floor(u), r = Math.floor(v), a = u - c, b = v - r, i = r * cols + c;
      const mix = (q: Float32Array) => (Math.min(12, q[i]!) * (1 - a) + Math.min(12, q[i + 1]!) * a) * (1 - b) + (Math.min(12, q[i + cols]!) * (1 - a) + Math.min(12, q[i + cols + 1]!) * a) * b;
      fill[y * PW + x] = mix(g.fill);
      hand[y * PW + x] = mix(g.hand);
    }
    // A road closes for trucks where the water on it is deeper than half a metre.
    const roads = twin.roads.map((r) => {
      const line = new Path2D();
      let shut = 99;
      r.p.forEach((p, i) => { const [x, y] = px(p); if (i) line.lineTo(x, y); else line.moveTo(x, y); const c = Math.min(rows - 1, Math.max(0, Math.floor((H - p[1]) / cell))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(p[0] / cell))); if (!r.b) shut = Math.min(shut, Math.max(g.fill[c]!, g.hand[c]! + 0.5)); });
      return { line, shut, big: r.s >= 40 };
    });
    return { fill, hand, roads };
  }, [twin, depth]);

  const i = Math.min(F.km2.length - 1, Math.round(stage / F.step)), route = Math.round(stage * 2), truck = data.routes.vehicle[route], boat = data.routes.boat[route]!;
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !sheet || !photo) return;
    const draw = requestAnimationFrame(() => {
      const c = cv.getContext("2d")!;
      c.globalAlpha = 1;
      c.fillStyle = "#0b151b";
      c.fillRect(0, 0, PW, PH);
      c.globalAlpha = 0.5;
      c.filter = "saturate(.45)";
      c.drawImage(photo, 0, 0, PW, PH);
      c.filter = "none";
      c.globalAlpha = 1;
      const im = c.getImageData(0, 0, PW, PH), d = im.data;
      for (let k = 0, q = 0; k < sheet.fill.length; k++, q += 4) {
        const over = stage - sheet.fill[k]!;
        if (over <= 0) continue;
        const deep = Math.min(1, Math.max(0, stage - sheet.hand[k]!) / 6), a = 0.9 * Math.min(1, over * 8), w = 1 - a;
        d[q] = d[q]! * w + (64 - deep * 46) * a; d[q + 1] = d[q + 1]! * w + (150 - deep * 78) * a; d[q + 2] = d[q + 2]! * w + (186 - deep * 72) * a;
      }
      c.putImageData(im, 0, 0);
      c.lineCap = c.lineJoin = "round";
      for (const pass of [false, true]) for (const r of sheet.roads) {
        const shut = r.shut <= stage;
        if (shut !== pass) continue;
        c.strokeStyle = shut ? "#fa4c53" : r.big ? "rgb(214 228 236 / .6)" : "rgb(170 192 204 / .3)";
        c.lineWidth = shut ? (r.big ? 2.2 : 1.2) : r.big ? 1.3 : 0.7;
        c.stroke(r.line);
      }
      const trip = (way: number, color: string, wide: number) => { for (const [w, s] of [[wide + 4, "#050b0f"], [wide, color]] as const) { c.beginPath(); data.ways[way]!.forEach((p, n) => { const [x, y] = px(p); if (n) c.lineTo(x, y); else c.moveTo(x, y); }); c.lineWidth = w; c.strokeStyle = s; c.stroke(); } };
      trip(boat.way, "#6fd3ff", 5);
      if (truck) trip(truck.way, "#ffd97a", 3);
      for (const [p, t] of [[data.base, "Fire station"], [GOAL, "People"]] as const) {
        const [x, y] = px(p);
        c.fillStyle = "#050b0f"; c.beginPath(); c.arc(x, y, 11, 0, 7); c.fill();
        c.fillStyle = t === "People" ? "#ff6a2b" : "#f0f5fa"; c.beginPath(); c.arc(x, y, 7, 0, 7); c.fill();
        c.font = "600 25px 'Space Grotesk Variable', sans-serif"; c.lineWidth = 6; c.strokeStyle = "#050b0f"; c.textAlign = "right"; c.strokeText(t, x - 18, y + 8); c.fillStyle = "#f0f5fa"; c.fillText(t, x - 18, y + 8);
      }
    });
    return () => cancelAnimationFrame(draw);
  }, [sheet, photo, stage, boat, truck]);

  useEffect(() => { if (depth === "deep") space.current?.set(stage, truck ? data.ways[truck.way]! : null, data.ways[boat.way]!); }, [depth, space, stage, truck, boat]);

  const rows: [string, string, string][] = [
    ["Under water", `${between(F.km2, stage).toFixed(1)} km²`, `of ${F.map} km²`], ["Roads closed to trucks", `${between(F.closed, stage).toFixed(0)} km`, `of ${Math.round(F.roads)} km`],
    ["Buildings standing in it", F.buildings[i]!.toLocaleString("en"), `of ${F.buildingsAll.toLocaleString("en")}`], ["Hospitals and clinics", String(F.health[i]!), `of ${F.healthAll}`],
  ];
  return (
    <section className="river" id="river" aria-labelledby="river-h">
      <div className="river-body" ref={box}>
        <div className="river-map" data-depth={depth} role="img" aria-label={`Relief of the city with the river at ${stage.toFixed(2)} metres. Closed roads are red.`} onPointerMove={(e) => { const [x, y, w, h] = spot(e); space.current?.pointer((x / w) * 2 - 1, (y / h) * 2 - 1); }} onPointerLeave={() => space.current?.pointer(0, 0)}>
          {depth === "flat" ? <canvas ref={canvas} width={PW} height={PH} /> : near && <><canvas key={id} ref={deep} className="deep" /><div className="tags-3d" ref={names}><b /><b /></div><p className="tall">Heights are drawn eight times larger</p></>}
          {twin === null && <p>The map did not load. The figures beside it still work.</p>}
        </div>
        <div className="river-side">
          <h2 id="river-h">Raise the river yourself.</h2>
          <p className="lede">Above two and a half metres, a truck from the fire station cannot reach these people any more. A boat still can.</p>
          <label className="river-pull"><span>River above its low level</span><output>{stage.toFixed(2)} m</output><input type="range" min={0} max={8} step={0.25} value={stage} aria-valuetext={`${stage.toFixed(2)} metres`} onChange={(e) => setStage(+e.target.value)} style={{ "--at": `${(stage / 8) * 100}%` } as React.CSSProperties} /></label>
          <dl className="river-n" aria-live="off">{rows.map(([t, n, of]) => <div key={t}><dt>{t}</dt><dd><b>{n}</b> {of}</dd></div>)}</dl>
          <ul className="river-trip"><li data-kind="truck" data-no={!truck || undefined}><b>Truck</b>{truck ? `${minutes(truck.s)}, ${(truck.m / 1000).toFixed(1)} km` : "No route"}</li><li data-kind="boat"><b>Boat team</b>{minutes(boat.s)}, {boat.wet ? `${(boat.wet / 1000).toFixed(1)} km through water` : "dry all the way"}</li></ul>
        </div>
      </div>
    </section>
  );
}
