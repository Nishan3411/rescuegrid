"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import type { Detection } from "@/lib/types";
import { Empty, Notice, Section, Status } from "../ui";

export const EXPOSURES = [["in_water", "In the water"], ["on_vehicle", "On a vehicle or tree"], ["on_roof", "On a roof"], ["on_ground", "On dry ground"]] as const;
export const NEEDS = [["none", "None reported"], ["vulnerable", "Children or elderly"], ["medical", "Medical emergency"]] as const;

function Review({ d, onDone }: { d: Detection; onDone: () => void }) {
  const { incidents, act, pick, focus, setLayers } = useApp();
  const [exposure, setExposure] = useState<string>("in_water");
  const [need, setNeed] = useState<string>("none");
  const [people, setPeople] = useState(1);
  const [note, setNote] = useState("");
  const [place, setPlace] = useState<[number, number] | null>(null);
  const [join, setJoin] = useState<string>("new");
  const [busy, setBusy] = useState(false);
  const at: [number, number] | null = place ?? (d.x !== null && d.y !== null ? [d.x, d.y] : null);
  const near = at ? incidents.filter((i) => i.status === "open").map((i) => ({ i, m: Math.hypot(i.x - at[0], i.y - at[1]) }))
    .filter((q) => q.m < 60).sort((a, b) => a.m - b.m).slice(0, 4) : [];
  const twin = near[0] && near[0].m <= Math.max(6, (d.radius95 ?? 0) + (near[0].i.radius95 ?? 0));

  async function decide(decision: "confirm" | "reject") {
    setBusy(true);
    const [kind, id] = join.split(":");
    const ok = await act(() => send("POST", `/api/detections/${d.id}/review`, {
      decision, people, exposure, vulnerability: need, note, ...(place && { x: place[0], y: place[1] }),
      ...(kind !== "new" && { join: Number(id), same_people: kind === "same" }),
    }), decision === "confirm" ? "Confirmed" : "Rejected");
    setBusy(false);
    if (ok) { setLayers({ points: [] }); onDone(); }
  }
  async function relocate() {
    const p = await pick("Click where this person is");
    if (p) { setPlace(p); setLayers({ points: [{ x: p[0], y: p[1], label: "+" }] }); }
  }

  return (
    <article className="review">
      <img src={`/api/detections/${d.id}/crop.jpg`} width={240} height={240} alt={`Frame at ${d.t_best.toFixed(1)} seconds with a box around the possible person`} />
      <div className="review-facts">
        <p><strong>Detection {d.id}</strong></p>
        <p>Model score {d.score.toFixed(2)}, seen in {d.sightings} frames.</p>
        {place ? <p>Placed by you.</p> : d.radius95 !== null ? <p>Position within {d.radius95.toFixed(0)} m (95 %). Modelled water there: {d.water_depth?.toFixed(1)} m.</p> : <p>Position unknown.</p>}
        <p className="btns">
          {at && <button className="btn small" onClick={() => focus(at[0], at[1], 260)}>Show on map</button>}
          <button className="btn small" onClick={() => void relocate()}>{at ? "Move" : "Place on map"}</button>
        </p>
      </div>
      <fieldset className="review-form" disabled={busy}>
        <legend className="sr">Decision</legend>
        <label className="field"><span>Where they are</span><select value={exposure} onChange={(e) => setExposure(e.target.value)}>{EXPOSURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field"><span>Special need</span><select value={need} onChange={(e) => setNeed(e.target.value)}>{NEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field short"><span>People</span><input type="number" min={1} max={200} value={people} onChange={(e) => setPeople(Number(e.target.value))} /></label>
        {near.length > 0 && <label className="field"><span>Count as</span>
          <select value={join} onChange={(e) => setJoin(e.target.value)}>
            <option value="new">A new incident</option>
            {near.flatMap(({ i, m }) => [
              <option key={`s${i.id}`} value={`same:${i.id}`}>Same people as incident {i.id} ({m.toFixed(0)} m away)</option>,
              <option key={`a${i.id}`} value={`add:${i.id}`}>More people at incident {i.id}</option>])}
          </select></label>}
        <label className="field"><span>Note</span><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
        {twin && join === "new" && <Notice tone="warn">Incident {near[0]!.i.id} is {near[0]!.m.toFixed(0)} m away. This may be the same person.</Notice>}
        <p className="btns">
          <button className="btn primary" disabled={!at || !people} onClick={() => void decide("confirm")}>Confirm a person</button>
          <button className="btn" onClick={() => void decide("reject")}>Not a person</button>
        </p>
        {!at && <p className="hint">Place the person on the map before confirming.</p>}
      </fieldset>
    </article>
  );
}

export function VerifyPanel() {
  const { detections, can, selected, select, open } = useApp();
  const pending = detections.filter((d) => d.status === "pending");
  const picked = selected?.startsWith("detection-") ? pending.find((d) => `detection-${d.id}` === selected) : undefined;
  const current = picked ?? pending[0];
  const done = detections.filter((d) => d.status !== "pending");
  const currentId = current?.id;
  useEffect(() => { if (currentId) select(`detection-${currentId}`); }, [currentId, select]);

  return (
    <>
      <p>A detection counts only after a person confirms it. Unreviewed detections never reach the priority list or a plan.</p>
      {!detections.length && <Empty>No detections yet. <button className="link-btn" onClick={() => open("footage")}>Scan some footage</button></Empty>}
      {detections.length > 0 && !pending.length && <Empty>Everything is reviewed. <button className="link-btn" onClick={() => open("priority")}>See the priorities</button></Empty>}
      {current && (can("verify") ? <Review key={current.id} d={current} onDone={() => select(null)} /> : <Notice>Your role can look at detections but not decide on them.</Notice>)}
      {pending.length > 1 && (
        <Section title={`Waiting (${pending.length})`}>
          <ul className="thumbs">{pending.map((d) => <li key={d.id}><button aria-pressed={d.id === current?.id} onClick={() => select(`detection-${d.id}`)}>
            <img src={`/api/detections/${d.id}/crop.jpg`} width={72} height={72} alt={`Detection ${d.id}, score ${d.score.toFixed(2)}`} /></button></li>)}</ul>
        </Section>)}
      {done.length > 0 && (
        <Section title="Decided">
          <ul className="rows">{done.map((d) => <li key={d.id} className="row static"><span className="grow">Detection {d.id}<small>by {d.reviewed_by}{d.incident_id ? `, incident ${d.incident_id}` : ""}{d.note ? `: ${d.note}` : ""}</small></span><Status value={d.status} /></li>)}</ul>
        </Section>)}
    </>
  );
}
