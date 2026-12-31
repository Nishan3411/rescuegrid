"use client";

import { useMemo, useRef, useState } from "react";
import { plural } from "@/lib/format";
import { useTwin } from "./near";
import { BASE, data } from "./repo";

type Say = "person" | "again" | "nobody";
const SAY: [Say, string, string][] = [["person", "Someone new", "1"], ["again", "Already counted", "2"], ["nobody", "Not a person", "3"]];
const WORD: Record<Say, string> = { person: "someone new", again: "already counted", nobody: "not a person" };
const X0 = 5588, X1 = 5722, Y0 = 4920, Y1 = 4998, all = data.found, people = data.people.length;
const sx = (x: number) => x - X0, sy = (y: number) => Y1 - y;

/** The user does the operator's job with the twelve candidates of a real scan. */
export function Find() {
  const box = useRef<HTMLDivElement>(null), twin = useTwin(box);
  const [says, setSays] = useState<Say[]>([]), [shown, setShown] = useState(false);
  const at = says.length, done = shown || at === all.length, now = all[Math.min(at, all.length - 1)]!;
  const houses = useMemo(() => twin?.buildings.filter((b) => b.p.some(([x, y]) => x > X0 - 20 && x < X1 + 20 && y > Y0 - 20 && y < Y1 + 20)).map((b) => "M" + b.p.map(([x, y]) => `${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`).join("L") + "Z").join("") ?? "", [twin]);
  const counted = says.filter((s) => s === "person").length, right = says.filter((s, i) => s === all[i]!.kind).length;
  const say = (s: Say) => setSays((l) => (l.length < all.length ? [...l, s] : l));
  const missed = all.flatMap((f, i) => (says[i] && says[i] !== f.kind ? [f] : []));
  return (
    <section className="find" id="find" aria-labelledby="find-h">
      <header className="head"><h2 id="find-h">Twelve pictures. How many people?</h2><p className="lede">The program scanned a 48-second flight and kept these twelve. You are the operator now. Watch the circles: the same person can turn up twice.</p></header>
      <div className="find-body" data-done={done || undefined} ref={box} onKeyDown={(e) => { const s = SAY.find((q) => q[2] === e.key); if (s && !done) say(s[0]); }}>
        <div className="find-pic">
          {done ? (
            <ol className="find-all">{all.map((f, i) => <li key={f.n} data-wrong={(says[i] && says[i] !== f.kind) || undefined}><img src={`${BASE}/find/${f.n}.webp`} width={320} height={320} alt={`Picture ${f.n}`} /><b>{f.n}</b></li>)}</ol>
          ) : (
            <img key={now.n} src={`${BASE}/find/${now.n}.webp`} width={320} height={320} alt={`Picture ${now.n}: what the model marked, cut out of the drone’s view. A photo cut-out on a computer-made street.`} />
          )}
        </div>
        <div className="find-map">
          <svg viewBox={`0 0 ${X1 - X0} ${Y1 - Y0}`} role="img" aria-label={done ? "Street plan with the true position of all ten people and the twelve circles of the program." : `Street plan. The circle for picture ${now.n} has a radius of ${now.r} metres. Circles you have already judged are numbered.`}>
            <path className="house" d={houses} />
            {all.map((f, i) => {
              if (!done && i > at) return null;
              const is = i === at && !done;
              return <g key={f.n} className="spot" data-now={is || undefined} data-say={done ? f.kind : says[i]}><circle cx={sx(f.x)} cy={sy(f.y)} r={f.r} />{!done && <text x={sx(f.x)} y={sy(f.y) + 1.3}>{f.n}</text>}</g>;
            })}
            {done && data.people.map((p, i) => <rect key={i} className="truth" x={sx(p.x) - 0.9} y={sy(p.y) - 0.9} width={1.8} height={1.8} />)}
            <path className="scale" d={`M4 ${Y1 - Y0 - 4}v-1.600M4 ${Y1 - Y0 - 4}h20m0 0v-1.600`} /><text className="scale-t" x={26} y={Y1 - Y0 - 3.2}>20 m</text>
          </svg>
        </div>
        <div className="find-say">
          {done ? (
            <div role="status" className="find-end">
              <h3>{at === all.length ? (counted === people ? `Ten. That is right.` : `You counted ${plural(counted, "person", "people")}. There were ten.`) : "Ten people."}</h3>
              <p>Two pictures show someone who was already counted: 10 is the person of picture 9, and 11 is the person of picture 1. The program did not notice{missed.length ? "" : at === all.length ? ", and you did" : ""}.</p>
              {missed.length > 0 && <p>You decided differently on {missed.map((f) => `picture ${f.n} (it was ${WORD[f.kind]})`).join(", ")}.</p>}
              {at === all.length && <p className="soft">{right} of 12 as in the true positions, which the clip comes with because it is computer-made.</p>}
              <button type="button" className="btn" onClick={() => { setSays([]); setShown(false); }}>Start again</button>
            </div>
          ) : (
            <>
              <p className="find-n" role="status"><b>Picture {now.n} of {all.length}</b><span>Score {now.score.toFixed(2)}, seen {now.frames} times, within {now.r} m</span></p>
              <div className="find-btns">{SAY.map(([s, t, k]) => <button type="button" key={s} className="btn" onClick={() => say(s)}><kbd>{k}</kbd>{t}</button>)}</div>
              <p className="find-back"><button type="button" className="link" disabled={!at} onClick={() => setSays((l) => l.slice(0, -1))}>Take the last one back</button><button type="button" className="link" onClick={() => setShown(true)}>Show me the answer</button></p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
