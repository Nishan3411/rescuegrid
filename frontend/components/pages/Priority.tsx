"use client";
import { useEffect, useMemo, useState } from "react";
import { send } from "@/lib/api";
import { pickId, useApp } from "@/lib/context";
import { FACTORS, exposure, need, scoreWith } from "@/lib/domain";
import { gridRef } from "@/lib/format";
import { Bars } from "../charts";
import { Empty, Note, Page, Section, Slider, Status } from "../ui";

export function Priority() {
  const { incidents, state, can, act, focus, frame, selected, select, go, world } = useApp(), [weights, setWeights] = useState(state.weights), [edit, setEdit] = useState(false);
  const stored = JSON.stringify(state.weights), changed = JSON.stringify(weights) !== stored;
  useEffect(() => { setWeights(JSON.parse(stored)); }, [stored]);
  useEffect(() => { if (!pickId(selected, "incident")) frame(incidents.filter((i) => i.status === "open" || i.status === "assigned").map((i) => [i.x, i.y])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const base = incidents.filter((i) => i.status === "open" || i.status === "assigned"), before = new Map(base.map((i, k) => [i.id, k]));
  const list = useMemo(() => base.map((i) => ({ i, score: changed ? scoreWith(i, weights) : i.priority.score })).sort((a, b) => b.score - a.score || a.i.id - b.i.id), [incidents, weights, changed]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = Object.values(weights).reduce((a, b) => a + b, 0), id = pickId(selected, "incident");
  return (
    <Page title="Rescue priority" about="Who should be reached first, and exactly why." end={base.some((i) => i.status === "open") && can("plan") && <button className="btn go" onClick={() => go("/allocation/")}>Assign teams</button>}>
      {!list.length && <Empty title="Nobody is waiting" action={<button className="btn" onClick={() => go("/review/")}>Go to the review</button>}>Confirm a candidate or add a phone report first.</Empty>}
      {changed && <Note tone="decide">You are looking at a trial order. Others still see the old one.</Note>}
      <ol className="rows ranked">{list.map(({ i, score }, k) => {
        const on = id === i.id, move = before.get(i.id)! - k, parts = Object.entries(weights).map(([f, w]) => [FACTORS[f] ?? f, total ? (100 * w * (i.priority.factors[f] ?? 0)) / total : 0] as const).sort((a, b) => b[1] - a[1]);
        return <li key={i.id}><button className="row" aria-expanded={on} onClick={() => { select(on ? null : `incident-${i.id}`); if (!on) focus(i.x, i.y, 520); }}>
          <span className="big">{Math.round(score)}</span><span className="grow"><strong>Incident {i.id}, {i.people} {i.people === 1 ? "person" : "people"}</strong><small>{exposure(i.exposure)}{i.vulnerability !== "none" && `, ${need(i.vulnerability).toLowerCase()}`}. {parts[0]![0]} counts most.</small>
            <span className="stackbar" aria-hidden="true">{parts.map(([f, v]) => <i key={f} style={{ width: `${v}%` }} />)}</span></span>
          {move !== 0 && changed && <span className="num small" aria-label={move > 0 ? `up ${move}` : `down ${-move}`}>{move > 0 ? `↑${move}` : `↓${-move}`}</span>}<Status value={i.status} /></button>
          {on && <div className="open"><Bars items={parts.map(([f, v]) => [f, v, v.toFixed(1)])} max={Math.max(25, parts[0]![1])} /><p className="small">In {gridRef(i.x, i.y, world.height)}. Water {i.depth_now.toFixed(1)} m now, {i.depth_later.toFixed(1)} m in three hours. {i.vehicle_reachable ? "A truck can get there." : "Only a boat can get there."} {i.note && `Note: ${i.note}`}</p><button className="link small" onClick={() => go("/registry/", `incident-${i.id}`)}>Open the full record</button></div>}</li>; })}</ol>
      <Section title="How the score works" end={can("configure") && <button className="link small" aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? "Hide the weights" : "Try other weights"}</button>}>
        <p>Seven factors between 0 and 1, averaged with the weights below, times 100. The weights are a choice of the command, not learned and not medically validated.</p>
        {edit ? <div className="stack" style={{ marginTop: 14 }}>{Object.keys(weights).map((k) => <Slider key={k} label={FACTORS[k] ?? k} min={0} max={10} step={0.5} value={weights[k]!} help={state.weight_help[k]} onChange={(v) => setWeights({ ...weights, [k]: v })} />)}
          {total === 0 && <Note tone="danger">At least one weight must be above zero.</Note>}
          {changed && <div className="btns"><button className="btn go" disabled={!total} onClick={() => void act(() => send("PUT", "/api/weights", weights), "Weights changed for everyone")}>Use for everyone</button><button className="btn" onClick={() => setWeights(state.weights)}>Undo</button></div>}</div>
          : <table className="tbl" style={{ marginTop: 10 }}><thead><tr><th>Factor</th><th className="n">Weight</th></tr></thead><tbody>{Object.entries(state.weights).map(([k, v]) => <tr key={k}><th scope="row">{FACTORS[k] ?? k}<small className="soft">{state.weight_help[k]}</small></th><td className="n">{v}</td></tr>)}</tbody></table>}
        {!can("configure") && <p className="hint" style={{ marginTop: 10 }}>Only the commander can change the weights.</p>}
      </Section>
    </Page>
  );
}
