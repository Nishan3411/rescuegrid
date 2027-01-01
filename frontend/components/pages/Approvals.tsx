"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { pickId, useApp } from "@/lib/context";
import { live, missionLine, profile } from "@/lib/domain";
import { depthAt } from "@/lib/flood";
import { gridRef, km, minutes, plural } from "@/lib/format";
import type { Mission, Pt } from "@/lib/types";
import { Icon } from "../icons";
import { Empty, Facts, Note, Page, Section, Seg, Status } from "../ui";

/** Water depth along a route, on the stage it was planned for. */
export function DepthProfile({ pts, stage, limit }: { pts: Pt[]; stage: number; limit: number }) {
  const { grid, world } = useApp();
  const cell = (x: number, y: number) => Math.min(world.rows - 1, Math.max(0, Math.floor((world.height - y) / world.cell))) * world.cols + Math.min(world.cols - 1, Math.max(0, Math.floor(x / world.cell)));
  const p = profile(pts, (x, y) => { const i = cell(x, y); return grid.hand[i] === 0 ? 0 : depthAt(grid, i, stage); }), W = 400, H = 74, top = Math.max(1, ...p.depth), len = p.m[p.m.length - 1] || 1;
  const x = (m: number) => (m / len) * W, y = (d: number) => 4 + (d / top) * (H - 22);
  return (
    <figure className="plot depth"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Water depth along the ${km(len)} route, at most ${Math.max(...p.depth).toFixed(1)} metres`}>
      <path d={`M0,4${p.m.map((m, i) => `L${x(m).toFixed(1)},${y(p.depth[i]!).toFixed(1)}`).join("")}L${W},4Z`} fill="var(--info)" opacity={0.75} /><line x1={0} x2={W} y1={4} y2={4} className="axis" />
      {limit < top && <><line x1={0} x2={W} y1={y(limit)} y2={y(limit)} className="cross" /><text x={W} y={y(limit) - 4} textAnchor="end">{limit} m</text></>}
      <text x={0} y={H - 2}>Start</text><text x={W} y={H - 2} textAnchor="end">{km(len)}</text></svg><figcaption>Water depth along the way, at most {Math.max(...p.depth).toFixed(1)} m. Cells are 30 m wide, so this can differ from the road check.</figcaption></figure>
  );
}

function Plan({ m }: { m: Mission }) {
  const { world, go } = useApp();
  if (m.plan.kind === "survey") {
    const p = m.plan;
    return <><Facts items={[["Duration", minutes(p.total_s)], ["Coverage", `${(p.coverage * 100).toFixed(0)} %`], ["Lowest battery", `${Math.min(...p.drones.map((d) => d.min_battery)).toFixed(0)} %`], ["Closest approach", p.min_separation === null ? "one drone" : `${p.min_separation.toFixed(0)} m`]]} />
      <p className="small">{p.request.drones} drones at {p.drones.map((d) => d.altitude).join(", ")} m over {Math.round(p.request.width)} × {Math.round(p.request.height)} m in {gridRef(p.request.x, p.request.y + p.request.height, world.height)}. The approved flight is exactly the one that was simulated.</p></>;
  }
  const p = m.plan;
  return (
    <>
      <Facts items={[["Duration", minutes(p.total_s)], ["Distance", km(p.metres)], ["Through water", km(p.wet_metres)], ["Deepest", `${p.max_depth.toFixed(1)} m`]]} />
      <ol className="stops">{p.stops.map((s) => <li key={s.incident}><span className="num">{minutes(s.arrive)}</span><span><button className="link" onClick={() => go("/registry/", `incident-${s.incident}`)}>Incident {s.incident}</button>, {plural(s.people, "person", "people")}, {gridRef(s.x, s.y, world.height)}</span></li>)}
        <li><span className="num">{minutes(p.total_s)}</span><span>{p.dropoff.name}, dry at the planned stage</span></li></ol>
      <DepthProfile pts={p.pts} stage={p.stage} limit={0.5} />
      <details className="tablet"><summary>Road by road</summary><ol className="roadlist">{p.legs.flatMap((l, k) => l.steps.map((s, j) => <li key={`${k}-${j}`}>{s.road}<span className="num">{km(s.m)}{s.depth > 0.1 ? `, ${s.depth.toFixed(1)} m deep` : ""}</span></li>))}</ol></details>
    </>
  );
}

function Card({ m }: { m: Mission }) {
  const { me, can, act, ask, state, follow } = useApp(), [note, setNote] = useState(""), [busy, setBusy] = useState(false), at = state.missions.find((x) => x.id === m.id);
  const run = async (job: () => Promise<unknown>, done: string) => { setBusy(true); const ok = await act(job, done); setBusy(false); return ok; };
  const decide = (approve: boolean) => void run(() => send("POST", `/api/missions/${m.id}/decision`, { approve, plan_hash: m.plan_hash, note }), approve ? `Mission ${m.id} approved` : `Mission ${m.id} rejected`);
  const stop = async () => {
    const going = m.status === "active";
    if (await ask({ title: going ? `Abort mission ${m.id}?` : `Cancel mission ${m.id}?`, text: going ? "The team stops where it is. People who are not on board go back to the queue." : "The plan is dropped and its incidents go back to the queue.", yes: going ? "Abort mission" : "Cancel mission", danger: true })) void run(() => send("POST", `/api/missions/${m.id}/stop`, { note: `${going ? "aborted" : "cancelled"} by ${me.username}` }), going ? "Mission aborted" : "Mission cancelled");
  };
  return (
    <div className="open">
      {at?.held && <Note tone="decide">Holding: {at.held}. It moves on by itself when the water falls.</Note>}
      <Plan m={m} />
      <ul className="sign">
        <li><Icon name="check" size={15} />Planned by {m.created_by}</li>
        <li className={m.approved_by ? "" : "gap"}><Icon name={m.approved_by ? "check" : "user"} size={15} />{m.approved_by ? `Approved by ${m.approved_by}` : m.status === "pending" ? "A second person has to approve" : "Not approved"}</li>
        <li className="num" title={m.plan_hash}>plan {m.plan_hash.slice(0, 12)}</li>
      </ul>
      {m.decision_note && <p className="small soft">Note: {m.decision_note}</p>}
      {m.status === "pending" && can("approve") && (m.created_by === me.username ? <Note tone="decide">You planned this mission, so someone else has to approve it.</Note> : <>
        <label className="field"><span>Note (optional)</span><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="btns"><button className="btn go" disabled={busy} onClick={() => decide(true)}>Approve mission</button><button className="btn" disabled={busy} onClick={() => decide(false)}>Reject</button></div></>)}
      {m.status === "pending" && !can("approve") && <Note>Waiting for the commander. The {me.role} role cannot approve.</Note>}
      <div className="btns">
        {m.status === "approved" && can("start") && <button className="btn go" disabled={busy} onClick={() => void run(() => send("POST", `/api/missions/${m.id}/start`), `Simulated mission ${m.id} started`)}>Start mission</button>}
        {m.status === "active" && <button className="btn" onClick={() => follow(m.kind === "rescue" ? `team-${m.team_id}` : `drone-${m.id}-D1`)}>Follow on the map</button>}
        {live(m) && can("start") && <button className="btn" disabled={busy} onClick={() => void stop()}>{m.status === "active" ? "Abort" : "Cancel"}</button>}
      </div>
    </div>
  );
}

export function Approvals() {
  const { missions, state, selected, select, setLayers, frame, go, can } = useApp();
  const waiting = missions.filter((m) => m.status === "pending" || m.status === "approved"), id = pickId(selected, "mission"), current = missions.find((m) => m.id === id);
  const [tab, setTab] = useState<"now" | "past">(current && !live(current) ? "past" : "now"), list = missions.filter((m) => (tab === "now") === live(m)).sort((a, b) => (tab === "now" ? rank(a) - rank(b) || a.id - b.id : b.id - a.id));
  useEffect(() => {
    const s = current?.plan.kind === "survey" ? current.plan : null;
    setLayers({ routes: (current ? [current] : missions.filter(live)).flatMap(missionLine), survey: s ? { area: s.request, sim: s, alt: s.request.altitude } : null });
  }, [current, missions, setLayers]);
  useEffect(() => {
    frame((current ? [current] : missions.filter(live)).flatMap(({ plan: p }) => (p.kind === "rescue" ? p.pts : [[p.request.x, p.request.y], [p.request.x + p.request.width, p.request.y + p.request.height]]) as [number, number][]));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Page title="Mission approvals" about="An operator plans, a second person approves. Nothing moves before that."
      end={<Seg label="Missions" value={tab} options={[["now", "Current"], ["past", "Finished"]]} onChange={setTab} />}>
      {!list.length && (tab === "now" ? <Empty title="No plan is waiting" action={can("plan") ? <button className="btn" onClick={() => go("/allocation/")}>Plan a rescue</button> : undefined}>Plans for teams and drones appear here.</Empty> : <Empty title="No finished missions yet" />)}
      <ul className="rows">{list.map((m) => {
        const at = state.missions.find((x) => x.id === m.id), elapsed = at?.elapsed ?? m.elapsed, on = id === m.id;
        return <li key={m.id}><button className="row" aria-expanded={on} onClick={() => select(on ? null : `mission-${m.id}`)}><Icon name={m.kind === "survey" ? "drone" : m.plan.kind === "rescue" && m.plan.mode === "vehicle" ? "truck" : "boat"} />
          <span className="grow"><strong>{m.title}</strong><small>Mission {m.id}{m.status === "active" ? `, ${minutes(Math.max(0, m.plan.total_s - elapsed))} left` : `, ${minutes(m.plan.total_s)}`}</small>{m.status === "active" && <progress max={m.plan.total_s} value={elapsed} aria-label={`Mission ${m.id} progress`} />}</span>
          {at?.held ? <Status value="pending" label="Holding" /> : <Status value={m.status} label={m.status === "approved" ? "Ready to start" : undefined} />}</button>{on && <Card m={m} />}</li>; })}</ul>
      {tab === "now" && waiting.length > 0 && <Section title="What approval means here"><p className="hint">The approval is tied to the plan you see, by its fingerprint. The server refuses to start anything else and refuses an author approving their own plan. The database itself also refuses to start a mission without the approval of a second person. The route is checked against the water once more at the start, and the team stops if a road ahead floods.</p></Section>}
    </Page>
  );
}
const rank = (m: Mission) => ["pending", "approved", "active"].indexOf(m.status);
