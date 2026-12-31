"use client";

import { useEffect, useRef, useState } from "react";
import { spot, useSpace } from "@/components/space";
import { write } from "@/twin/stage";
import type { Gate } from "~/scene/gate";
import { useTwin } from "./near";
import { BASE, data } from "./repo";

const TRY: Record<string, [string, string]> = {
  early: ["Start it without a signature", "The operator who wrote the plan is in a hurry."], own: ["Sign your own plan", "The commander wrote this one, and may sign plans."], sign: ["Sign as an operator", "The role is not allowed to."],
  changed: ["Sign a plan that has changed", "The route on the screen is not the one on the server."], direct: ["Go around the program", "Write “under way” straight into the database."], second: ["Ask a second person", "A commander reads the plan of the operator."],
};
const ORDER = ["early", "sign", "own", "changed", "direct", "second"], P = data.plan.pts, xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
const tall = y1 - y0 + 320, line = "M" + P.map(([x, y]) => `${x - x0} ${y1 - y}`).join("L");

/** Every way around the second person, with the answer the real server gave. */
export function Sign() {
  const [tried, setTried] = useState<string[]>([]), ok = tried.includes("second");
  const box = useRef<HTMLDivElement>(null), names = useRef<HTMLDivElement>(null), twin = useTwin(box);
  const { canvas, space, depth, id } = useSpace<Gate>(async (c, o) => { const m = await import("~/scene/gate"); return m.gate(c, twin!, data, BASE, { ...o, names: (l) => write(names.current?.children, l) }); }, twin ? "gate" : "");
  useEffect(() => { if (depth === "deep") space.current?.set(tried.length, ok); }, [depth, space, tried, ok]);
  const answer = (k: string) => data.answers.find((a) => a.what === k)!;
  return (
    <section className="gate" id="sign" aria-labelledby="sign-h">
      <header className="head"><h2 id="sign-h">Try to send a boat on your own.</h2><p className="lede">Six ways to get this mission started. The answers were recorded from the real server.</p></header>
      <div className="gate-body" ref={box}>
        <div className="gate-plan" data-ok={ok || undefined}>
          <div className="gate-map" data-depth={depth} role="img" aria-label={`The route of the plan. ${ok ? "It is green: approved. The barrier is open and the boat is under way." : "It is orange and dashed: not approved. The boat waits at a closed barrier."}`} onPointerMove={(e) => { const [x, y, w, h] = spot(e); space.current?.pointer((x / w) * 2 - 1, (y / h) * 2 - 1); }} onPointerLeave={() => space.current?.pointer(0, 0)}>
            {depth === "flat" || !twin ? <svg viewBox={`${data.world.width - tall * 1.42 - x0} -160 ${tall * 1.42} ${tall}`}><image href={`${BASE}/satellite.webp`} x={-x0} y={y1 - data.world.height} width={data.world.width} height={data.world.height} preserveAspectRatio="none" /><path d={line} /><circle cx={P[0]![0] - x0} cy={y1 - P[0]![1]} r={52} /><rect x={P[P.length - 1]![0] - x0 - 50} y={y1 - P[P.length - 1]![1] - 50} width={100} height={100} /></svg> : <><canvas key={id} ref={canvas} className="deep" /><div className="tags-3d" ref={names}><b /><b /></div></>}
          </div>
          {depth !== "flat" && <p className="tall">Boat and barrier are drawn much larger than life.</p>}
          <h3>{data.plan.title}</h3>
          <p>{data.plan.minutes} minutes, {(data.plan.m / 1000).toFixed(1)} km, water up to {data.plan.deep} m deep. Ends at {data.plan.to}.</p>
          <p className="gate-hash">Fingerprint of this plan <code>{data.plan.hash.slice(0, 16)}…</code></p>
          <p className="signed" data-ok={ok || undefined}>{ok ? "Approved by a second person" : "Waiting for a second person"}</p>
        </div>
        <ol className="gate-try">{ORDER.map((k) => {
          const a = answer(k), open = tried.includes(k), good = a.status === 200;
          return (
            <li key={k} data-open={open || undefined} data-good={good || undefined}>
              <button type="button" aria-disabled={open} onClick={() => !open && setTried([...tried, k])}><b>{TRY[k]![0]}</b><span>{TRY[k]![1]}</span></button>
              <p role="status">{open && <><b>{good ? "Accepted" : "Refused"}</b><q>{good ? "The mission may start." : a.answer}</q></>}</p>
            </li>
          );
        })}</ol>
      </div>
    </section>
  );
}
