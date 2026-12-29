"use client";
import { useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { words } from "@/lib/format";
import type { Incident } from "@/lib/types";
import { Empty, Section, Slider, Status } from "../ui";
import { EXPOSURES, NEEDS } from "./Verify";

function Why({ i }: { i: Incident }) {
  const parts = Object.entries(i.priority.contributions).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...parts.map(([, v]) => v), 1);
  return (
    <table className="why"><caption>Points by factor, {i.priority.score} in total</caption><tbody>
      {parts.map(([k, v]) => <tr key={k}><th scope="row">{words(k)}</th><td className="bar"><span style={{ width: `${(v / max) * 100}%` }} /></td><td className="n">{v.toFixed(1)}</td></tr>)}
    </tbody></table>
  );
}

function ReportForm() {
  const { pick, act, setLayers } = useApp();
  const [at, setAt] = useState<[number, number] | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    const ok = await act(() => send("POST", "/api/incidents", { x: at![0], y: at![1], people: Number(f.get("people")), exposure: f.get("exposure"),
      vulnerability: f.get("need"), note: f.get("note") }), "Incident added");
    if (ok) { form.reset(); setAt(null); setLayers({ points: [] }); }
  }
  return (
    <form onSubmit={submit} className="stack">
      <p className="btns"><button type="button" className="btn" onClick={() => void pick("Click where the people are").then((p) => { if (p) { setAt(p); setLayers({ points: [{ x: p[0], y: p[1], label: "+" }] }); } })}>
        {at ? "Move the position" : "Choose the position on the map"}</button></p>
      <label className="field short"><span>People</span><input name="people" type="number" min={1} max={200} defaultValue={1} required /></label>
      <label className="field"><span>Where they are</span><select name="exposure">{EXPOSURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="field"><span>Special need</span><select name="need">{NEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="field"><span>Note</span><input name="note" maxLength={500} /></label>
      <button className="btn" disabled={!at}>Add incident</button>
    </form>
  );
}

export function PriorityPanel() {
  const { incidents, state, can, act, focus, selected, select, open } = useApp();
  const [weights, setWeights] = useState(state.weights);
  const live = incidents.filter((i) => i.status !== "closed");
  const changed = Object.keys(weights).some((k) => weights[k] !== state.weights[k]);
  return (
    <>
      {!live.length && <Empty>No verified incident yet. Confirm a detection or add a phone report below.</Empty>}
      <ol className="ranked">
        {live.map((i) => {
          const on = selected === `incident-${i.id}`;
          return (
            <li key={i.id}>
              <button className="row" aria-expanded={on} onClick={() => { select(on ? null : `incident-${i.id}`); if (!on) focus(i.x, i.y, 600); }}>
                <span className="score">{Math.round(i.priority.score)}</span>
                <span className="grow"><strong>Incident {i.id}: {i.people} {i.people === 1 ? "person" : "people"}</strong>
                  <small>{EXPOSURES.find(([v]) => v === i.exposure)?.[1]}{i.vulnerability !== "none" && `, ${NEEDS.find(([v]) => v === i.vulnerability)?.[1].toLowerCase()}`}. Water {i.depth_now.toFixed(1)} m, {i.depth_later.toFixed(1)} m in 3 h.</small></span>
                <Status value={i.status} />
              </button>
              {on && <div className="detail"><Why i={i} />
                <p className="hint">{i.lat.toFixed(5)}, {i.lon.toFixed(5)}. Source: {i.source}. {i.vehicle_reachable ? "A truck can reach it." : "Only a boat can reach it."}{i.note && ` Note: ${i.note}`}</p>
                {i.status === "open" && can("verify") && <button className="btn small" onClick={() => void act(() => send("POST", `/api/incidents/${i.id}/close`, { note: "closed by operator" }), `Incident ${i.id} closed`)}>Close without rescue</button>}
              </div>}
            </li>);
        })}
      </ol>
      {live.some((i) => i.status === "open") && can("plan") && <button className="btn primary" onClick={() => open("missions")}>Plan the rescue</button>}

      <Section title="How the score works">
        <p>Each factor is between 0 and 1. The score is their weighted average, times 100.</p>
        {Object.keys(weights).map((k) => <Slider key={k} label={words(k)} min={0} max={10} step={0.5} value={weights[k]!} disabled={!can("configure")} help={state.weight_help[k]}
          onChange={(v) => setWeights({ ...weights, [k]: v })} />)}
        {changed && <p className="btns"><button className="btn primary" onClick={() => void act(() => send("PUT", "/api/weights", weights), "Weights changed")}>Apply weights</button><button className="btn" onClick={() => setWeights(state.weights)}>Undo</button></p>}
        {!can("configure") && <p className="hint">Only the commander can change the weights.</p>}
      </Section>
      {can("verify") && <Section title="Add a phone report"><ReportForm /></Section>}
    </>
  );
}
