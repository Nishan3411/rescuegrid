"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { km, minutes } from "@/lib/format";
import type { Mission, PlanPreview, PlanSide } from "@/lib/types";
import { Empty, Notice, Section, Status } from "../ui";

export const ROUTE_COLOR = { boat: "#0f6f8f", vehicle: "#c4441c" } as const;

function Compare({ p }: { p: PlanPreview }) {
  const { teams } = useApp();
  const row = (label: string, f: (s: PlanSide) => string) => <tr><th scope="row">{label}</th><td className="n">{f(p.optimised)}</td><td className="n">{f(p.greedy)}</td></tr>;
  const missed = Object.entries(p.optimised.unassigned);
  return (
    <>
      <table className="grid"><thead><tr><th /><th className="n">Optimised</th><th className="n">Greedy</th></tr></thead><tbody>
        {row("Incidents served", (s) => String(s.incidents))}{row("People", (s) => String(s.people))}
        {row("Value (priority, less travel time)", (s) => s.value.toFixed(1))}{row("Last team arrives", (s) => `${s.last_arrival_min} min`)}
      </tbody></table>
      <ul className="plain">{p.optimised.teams.map((t) => <li key={t.team}><strong>{teams.find((x) => x.id === t.team)?.name}</strong>: incident {t.incidents.join(", then ")}</li>)}</ul>
      {missed.length > 0 && <Notice tone="warn">Not assigned: {missed.map(([i, why]) => `incident ${i} (${why})`).join("; ")}.</Notice>}
      <p className="hint">Roads are checked against a river stage of {p.stage.toFixed(2)} m, the highest expected in the next two hours. {p.optimised.proven_optimal ? "The solver proved this assignment optimal for its value function." : "The solver stopped before proving this is optimal."}</p>
    </>
  );
}

function Detail({ m }: { m: Mission }) {
  if (m.plan.kind === "survey") {
    const p = m.plan;
    return <p>{p.request.drones} drones at {p.drones.map((d) => d.altitude).join(", ")} m cover {(p.coverage * 100).toFixed(0)} % in {minutes(p.total_s)}. {p.min_separation !== null && `Closest approach ${p.min_separation.toFixed(0)} m. `}Lowest battery {Math.min(...p.drones.map((d) => d.min_battery)).toFixed(0)} %.</p>;
  }
  const p = m.plan;
  return (
    <>
      <p>{km(p.metres)} in {minutes(p.total_s)}, of which {km(p.wet_metres)} through water up to {p.max_depth.toFixed(1)} m deep.</p>
      <ol className="plain">
        {p.stops.map((s) => <li key={s.incident}>Incident {s.incident}, {s.people} {s.people === 1 ? "person" : "people"}, after {minutes(s.arrive)}</li>)}
        <li>{p.dropoff.name}, after {minutes(p.total_s)}</li>
      </ol>
      <details><summary>Road by road</summary><ol className="steps">{p.legs.flatMap((l, k) => l.steps.map((s, j) => <li key={`${k}-${j}`}>{s.road}<span>{km(s.m)}{s.depth > 0.1 ? `, ${s.depth.toFixed(1)} m water` : ""}</span></li>))}</ol></details>
    </>
  );
}

export function MissionsPanel() {
  const { missions, incidents, state, me, can, act, setLayers, focus } = useApp();
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [on, setOn] = useState<number | null>(missions.find((m) => ["pending", "approved", "active"].includes(m.status))?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const current = missions.find((m) => m.id === on);
  const openCount = incidents.filter((i) => i.status === "open").length;

  useEffect(() => {
    const shown = current ? [current] : missions.filter((m) => m.status === "active" || m.status === "approved");
    const s = current?.plan.kind === "survey" ? current.plan : null;
    setLayers({
      routes: shown.flatMap((m) => (m.plan.kind === "rescue" ? [{ pts: m.plan.pts, color: ROUTE_COLOR[m.plan.mode], dashed: m.status === "pending" }] : [])),
      survey: s ? { area: s.request, sim: s, alt: s.request.altitude } : null,
    });
  }, [current, missions, setLayers]);

  const run = async (job: () => Promise<unknown>, done?: string) => { setBusy(true); const ok = await act(job, done); setBusy(false); return ok; };
  const decide = (m: Mission, approve: boolean) => run(() => send("POST", `/api/missions/${m.id}/decision`, { approve, plan_hash: m.plan_hash, note }), approve ? "Mission approved" : "Mission rejected").then((ok) => ok && setNote(""));

  return (
    <>
      <p>An operator plans. The commander approves. Nothing moves before that, and nobody can approve their own plan.</p>
      {can("plan") && (openCount ? (
        <>
          <p className="btns">
            <button className="btn" disabled={busy} onClick={() => void run(async () => setPreview(await send<PlanPreview>("POST", "/api/plans/preview")))}>{busy ? "Working" : `Plan for ${openCount} open incident${openCount > 1 ? "s" : ""}`}</button>
            {preview && <button className="btn primary" disabled={busy} onClick={() => void run(async () => { const r = await send<{ missions: number[] }>("POST", "/api/plans/submit"); setPreview(null); setOn(r.missions[0] ?? null); }, "Sent for approval")}>Send for approval</button>}
          </p>
          {preview && <Compare p={preview} />}
        </>
      ) : <p className="hint">There is no open incident to plan for.</p>)}

      <Section title="Missions">
        {!missions.length && <Empty>No missions yet.</Empty>}
        <ul className="ranked">
          {missions.map((m) => {
            const live = state.missions.find((x) => x.id === m.id), sel = on === m.id, elapsed = live?.elapsed ?? m.elapsed;
            return (
              <li key={m.id}>
                <button className="row" aria-expanded={sel} onClick={() => { setOn(sel ? null : m.id); if (!sel && m.plan.kind === "rescue" && m.plan.stops[0]) focus(m.plan.stops[0].x, m.plan.stops[0].y, 2200); if (!sel && m.plan.kind === "survey") focus(m.plan.request.x + m.plan.request.width / 2, m.plan.request.y + m.plan.request.height / 2, 1800); }}>
                  <span className="grow"><strong>{m.title}</strong><small>Mission {m.id}, planned by {m.created_by}{m.approved_by && `, approved by ${m.approved_by}`}</small></span>
                  <Status value={m.status} label={m.status === "active" ? "under way" : m.status === "pending" ? "needs approval" : undefined} />
                </button>
                {m.status === "active" && <div className="progress"><progress max={m.plan.total_s} value={elapsed} aria-label={`Mission ${m.id} progress`} /><span>{minutes(Math.max(0, m.plan.total_s - elapsed))} left</span></div>}
                {live?.held && <Notice tone="warn">Holding: {live.held}.</Notice>}
                {sel && (
                  <div className="detail">
                    <Detail m={m} />
                    {m.decision_note && <p className="hint">Note: {m.decision_note}</p>}
                    {m.status === "pending" && can("approve") && (m.created_by === me.username ? <Notice>You planned this mission, so someone else has to approve it.</Notice> : (
                      <>
                        <label className="field"><span>Note (optional)</span><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
                        <p className="btns"><button className="btn primary" disabled={busy} onClick={() => void decide(m, true)}>Approve mission</button><button className="btn" disabled={busy} onClick={() => void decide(m, false)}>Reject</button></p>
                      </>))}
                    {m.status === "pending" && !can("approve") && <Notice>Waiting for the commander.</Notice>}
                    <p className="btns">
                      {m.status === "approved" && can("start") && <button className="btn primary" disabled={busy} onClick={() => void run(() => send("POST", `/api/missions/${m.id}/start`), "Simulated mission started")}>Start mission</button>}
                      {["pending", "approved", "active"].includes(m.status) && can("start") && <button className="btn" disabled={busy} onClick={() => void run(() => send("POST", `/api/missions/${m.id}/stop`, { note: "stopped by operator" }), m.status === "active" ? "Mission aborted" : "Mission cancelled")}>{m.status === "active" ? "Abort" : "Cancel"}</button>}
                    </p>
                  </div>)}
              </li>);
          })}
        </ul>
      </Section>
    </>
  );
}
