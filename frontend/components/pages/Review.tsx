"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { send } from "@/lib/api";
import { pickId, useApp } from "@/lib/context";
import { EXPOSURES, NEEDS } from "@/lib/domain";
import { gridRef } from "@/lib/format";
import type { Detection } from "@/lib/types";
import { Empty, Note, Page, Section, Status } from "../ui";

function Decide({ d, onDone }: { d: Detection; onDone: (decision: "confirm" | "reject") => void }) {
  const { incidents, act, pick, focus, setLayers, world, go } = useApp();
  const [exposure, setExposure] = useState<string>("in_water"), [needs, setNeeds] = useState<string>("none"), [people, setPeople] = useState(1), [note, setNote] = useState("");
  const [place, setPlace] = useState<[number, number] | null>(null), [join, setJoin] = useState("new"), [busy, setBusy] = useState(false);
  const at: [number, number] | null = place ?? (d.x !== null && d.y !== null ? [d.x, d.y] : null);
  const near = at ? incidents.filter((i) => i.status === "open").map((i) => ({ i, m: Math.hypot(i.x - at[0], i.y - at[1]) })).filter((q) => q.m < 60).sort((a, b) => a.m - b.m).slice(0, 4) : [];
  const twin = near[0] && near[0].m <= Math.max(6, (d.radius95 ?? 0) + (near[0].i.radius95 ?? 0)), tooFar = d.water_depth !== null && d.water_depth < 0.1 && exposure === "in_water";

  const decide = useCallback(async (decision: "confirm" | "reject") => {
    if (busy || (decision === "confirm" && (!at || !people))) return;
    setBusy(true);
    const [kind, id] = join.split(":");
    const ok = await act(() => send("POST", `/api/detections/${d.id}/review`, { decision, people, exposure, vulnerability: needs, note, ...(place && { x: place[0], y: place[1] }), ...(kind !== "new" && { join: Number(id), same_people: kind === "same" }) }), decision === "confirm" ? `Candidate ${d.id} confirmed` : `Candidate ${d.id} rejected`);
    setBusy(false);
    if (ok) { setLayers({ points: [] }); onDone(decision); }
  }, [busy, at, people, join, act, d.id, exposure, needs, note, place, setLayers, onDone]);
  const latest = useRef(decide);
  latest.current = decide;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input,select,textarea") || document.querySelector("[role=dialog]")) return;
      if (e.key === "c") { e.preventDefault(); void latest.current("confirm"); } else if (e.key === "r") { e.preventDefault(); void latest.current("reject"); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => { if (d.x !== null && d.y !== null) focus(d.x, d.y, 210); }, [d.id, d.x, d.y, focus]);
  async function relocate() {
    const p = await pick("Click where this person is");
    if (p) { setPlace(p); setLayers({ points: [{ x: p[0], y: p[1], label: "Here" }] }); }
  }

  return (
    <article className="case" aria-label={`Candidate ${d.id}`}>
      <figure><img src={`/api/detections/${d.id}/crop.jpg`} width={400} height={400} alt={`Video frame at ${d.t_best.toFixed(1)} seconds with a box around the possible person`} />
        <figcaption><b>Candidate {d.id}</b><span className="num">score {d.score.toFixed(2)}</span><span className="num">{d.sightings} frames</span><button className="link" onClick={() => go("/feeds/", `detection-${d.id}`)}>Watch the clip</button></figcaption></figure>
      <p className="small">{at ? <>In {gridRef(at[0], at[1], world.height)}. {place ? "Placed by you." : <>The position is good to {d.radius95?.toFixed(0)} m (95 %). The model has {d.water_depth?.toFixed(1)} m of water there.</>} </> : "The position is unknown, because this clip has no telemetry. "}
        <button className="link" onClick={() => void relocate()}>{at ? "Move it" : "Place it on the map"}</button></p>
      <fieldset disabled={busy} className="stack"><legend className="sr">Your decision</legend>
        <div className="two">
          <label className="field"><span>Where they are</span><select value={exposure} onChange={(e) => setExposure(e.target.value)}>{EXPOSURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field"><span>Special need</span><select value={needs} onChange={(e) => setNeeds(e.target.value)}>{NEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field"><span>People</span><input type="number" min={1} max={200} value={people} onChange={(e) => setPeople(Number(e.target.value))} /></label>
          <label className="field"><span>Note</span><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
        </div>
        {near.length > 0 && <label className="field"><span>Count as</span><select value={join} onChange={(e) => setJoin(e.target.value)}><option value="new">A new incident</option>
          {near.flatMap(({ i, m }) => [<option key={`s${i.id}`} value={`same:${i.id}`}>The same people as incident {i.id}, {m.toFixed(0)} m away</option>, <option key={`a${i.id}`} value={`add:${i.id}`}>More people at incident {i.id}</option>])}</select></label>}
        {twin && join === "new" && <Note tone="decide">Incident {near[0]!.i.id} is {near[0]!.m.toFixed(0)} m away. This may be the same person.</Note>}
        {tooFar && <Note>The model has no water at this place. Check whether the person is really in the water.</Note>}
        <div className="btns verdict"><button className="btn go" disabled={!at || !people} onClick={() => void decide("confirm")}>Confirm a person <kbd>C</kbd></button><button className="btn" onClick={() => void decide("reject")}>Not a person <kbd>R</kbd></button></div>
      </fieldset>
    </article>
  );
}

export function Review() {
  const { detections, can, selected, select, go } = useApp();
  const pending = detections.filter((d) => d.status === "pending"), id = pickId(selected, "detection"), current = pending.find((d) => d.id === id) ?? pending[0], done = detections.filter((d) => d.status !== "pending");
  const [turned, setTurned] = useState<{ id: number; as: string } | null>(null);
  useEffect(() => { if (!turned) return; const t = setTimeout(() => setTurned(null), 650); return () => clearTimeout(t); }, [turned]);
  const at = current ? pending.indexOf(current) : -1, shown = current?.id;
  useEffect(() => { if (shown && id !== shown) select(`detection-${shown}`); }, [shown, id, select]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input,select,textarea") || document.querySelector("[role=dialog]")) return;
      const to = e.key === "j" ? pending[at + 1] : e.key === "k" ? pending[at - 1] : undefined;
      if (to) { e.preventDefault(); select(`detection-${to.id}`); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pending, at, select]);
  return (
    <Page title="Detection review" about={pending.length ? `${pending.length} waiting. Nothing here reaches a plan before you decide.` : "A candidate counts only after a person confirms it."}>
      {pending.length > 1 && <ul className="film" aria-label="Waiting candidates">{pending.map((d) => <li key={d.id}><button aria-pressed={d.id === current?.id} aria-label={`Candidate ${d.id}, score ${d.score.toFixed(2)}`} onClick={() => select(`detection-${d.id}`)}><img src={`/api/detections/${d.id}/crop.jpg`} width={60} height={60} alt="" /></button></li>)}</ul>}
      <div className="sheets">
      {turned && <div key={turned.id} className={`turned ${turned.as}`} aria-hidden="true"><img src={`/api/detections/${turned.id}/crop.jpg`} width={400} height={400} alt="" /><b>{turned.as === "confirm" ? "Confirmed" : "Not a person"}</b></div>}
      {!detections.length && <Empty title="Nobody has been found yet" action={<button className="btn go" onClick={() => go("/feeds/")}>Scan some footage</button>}>Candidates come from drone footage.</Empty>}
      {detections.length > 0 && !pending.length && <Empty title="Everything is reviewed" action={<button className="btn go" onClick={() => go("/priority/")}>See who comes first</button>} />}
      {current && (can("verify") ? <Decide key={current.id} d={current} onDone={(as) => { setTurned({ id: current.id, as }); select(null); }} /> : <><img className="crop" src={`/api/detections/${current.id}/crop.jpg`} width={400} height={400} alt={`Candidate ${current.id}`} /><Note>Your role can look at candidates but not decide on them.</Note></>)}
      </div>
      {done.length > 0 && <Section title={`Decided (${done.length})`}>
        <ul className="rows">{done.map((d) => <li key={d.id} className="row"><img src={`/api/detections/${d.id}/crop.jpg`} width={40} height={40} alt="" loading="lazy" /><span className="grow"><strong>Candidate {d.id}</strong><small>by {d.reviewed_by}{d.incident_id ? <>, <button className="link" onClick={() => go("/registry/", `incident-${d.incident_id}`)}>incident {d.incident_id}</button></> : ""}{d.note ? `. ${d.note}` : ""}</small></span><Status value={d.status} /></li>)}</ul>
      </Section>}
      <p className="hint" style={{ marginTop: 20 }}>The score comes from the detector and is not a probability. On real aerial test images this detector found about a third of the people, so an empty queue does not mean an empty roof.</p>
    </Page>
  );
}
