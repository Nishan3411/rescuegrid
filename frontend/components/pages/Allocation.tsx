"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { live, missionLine } from "@/lib/domain";
import { gridRef, plural } from "@/lib/format";
import type { PlanPreview, PlanSide } from "@/lib/types";
import { Icon } from "../icons";
import { Empty, Note, Page, Section, Status } from "../ui";

export function Allocation() {
  const { teams, incidents, missions, state, world, can, act, go, setLayers, focus, follow, selected } = useApp();
  const [reserve, setReserve] = useState<string[]>([]), [preview, setPreview] = useState<PlanPreview | null>(null), [busy, setBusy] = useState(false);
  const open = incidents.filter((i) => i.status === "open"), free = teams.filter((t) => t.state === "available"), send_ = free.filter((t) => !reserve.includes(t.id));
  const name = (id: string) => teams.find((t) => t.id === id)?.name ?? id, focusTeam = selected?.startsWith("team-") ? selected.slice(5) : null;
  useEffect(() => { setPreview(null); }, [reserve, open.length, free.length]);
  useEffect(() => {
    // Straight lines only show who serves whom; roads are chosen when the plan is submitted.
    const lines = preview ? preview.optimised.teams.flatMap((t) => { const team = teams.find((x) => x.id === t.team)!; const pts = [[team.x, team.y] as [number, number], ...t.incidents.map((i) => { const q = incidents.find((x) => x.id === i)!; return [q.x, q.y] as [number, number]; })]; return [{ pts, color: "#ff6a2b", dashed: true, width: 4 }]; }) : missions.filter(live).flatMap(missionLine);
    setLayers({ routes: lines });
  }, [preview, missions, teams, incidents, setLayers]);
  const run = async (job: () => Promise<unknown>, done?: string) => { setBusy(true); const ok = await act(job, done); setBusy(false); return ok; };
  const row = (l: string, f: (s: PlanSide) => string) => <tr><th scope="row">{l}</th><td className="n">{f(preview!.optimised)}</td><td className="n">{f(preview!.greedy)}</td></tr>;

  return (
    <Page title="Resource allocation" about="Which team goes where. The result is a proposal that still needs approval.">
      <Section title="Teams">
        <ul className="rows">{teams.map((t) => {
          const l = state.teams.find((x) => x.id === t.id), kept = reserve.includes(t.id), x = l?.x ?? t.x, y = l?.y ?? t.y;
          return <li key={t.id} className="pair"><button className="row" aria-current={focusTeam === t.id ? "true" : undefined} onClick={() => (t.state === "active" ? follow(`team-${t.id}`) : focus(x, y, 700))}><Icon name={t.mode === "boat" ? "boat" : "truck"} /><span className="grow"><strong>{t.name}</strong><small>{t.seats} seats, {plural(t.kits, "medical kit")}, {gridRef(x, y, world.height)}</small></span><Status value={t.state} label={kept && t.state === "available" ? "In reserve" : t.state === "pending" ? "Plan waits" : undefined} /></button>
            {t.state === "available" && can("plan") && <button className="link small" aria-pressed={kept} onClick={() => setReserve(kept ? reserve.filter((r) => r !== t.id) : [...reserve, t.id])}>{kept ? "Use it" : "Hold back"}</button>}</li>; })}</ul>
      </Section>
      <Section title="Proposal">
        {!open.length ? <Empty title="No open incident" action={<button className="btn" onClick={() => go("/registry/")}>See the registry</button>}>Confirmed people without a team appear here.</Empty>
          : !free.length ? <Empty title="Every team is busy">A team is free again when its mission ends.</Empty>
          : <>
            <p>{plural(open.length, "open incident")} for {send_.length === free.length ? plural(free.length, "free team") : `${send_.length} of ${free.length} free teams`}.</p>
            <div className="btns" style={{ marginTop: 12 }}>
              <button className={`btn ${preview ? "" : "go"}`} disabled={busy || !can("plan") || !send_.length} onClick={() => void run(async () => setPreview(await send<PlanPreview>("POST", "/api/plans/preview", { reserve })))}>{busy ? "Working" : preview ? "Calculate again" : "Propose an assignment"}</button>
              {preview && preview.optimised.teams.length > 0 && <button className="btn go" disabled={busy} onClick={() => void run(async () => { const r = await send<{ missions: number[] }>("POST", "/api/plans/submit", { reserve }); go("/approvals/", `mission-${r.missions[0]}`); }, "Sent for approval")}>Send for approval</button>}
            </div>
            {!can("plan") && <Note>Your role cannot plan missions.</Note>}
          </>}
        {preview && <div className="stack" style={{ marginTop: 16 }}>
          <ul className="rows">{preview.optimised.teams.map((t) => <li key={t.team} className="row"><Icon name={teams.find((x) => x.id === t.team)?.mode === "boat" ? "boat" : "truck"} /><span className="grow"><strong>{name(t.team)}</strong><small>Incident {t.incidents.join(", then ")}</small></span><span className="num small">{Math.round(t.last_arrival_s / 60)} min</span></li>)}</ul>
          {Object.keys(preview.optimised.unassigned).length > 0 && <Note tone="decide">Not assigned: {Object.entries(preview.optimised.unassigned).map(([i, why]) => `incident ${i} (${why})`).join("; ")}.</Note>}
          <table className="tbl"><caption>Compared with sending the nearest free team each time</caption><thead><tr><th /><th className="n">Optimised</th><th className="n">Greedy</th></tr></thead><tbody>
            {row("Incidents served", (s) => String(s.incidents))}{row("People", (s) => String(s.people))}{row("Value", (s) => s.value.toFixed(1))}{row("Last arrival", (s) => `${s.last_arrival_min} min`)}</tbody></table>
          <p className="hint">Value is priority minus travel time. Roads are checked for a river stage of {preview.stage.toFixed(2)} m, the highest expected in two hours. {preview.optimised.proven_optimal ? "The solver proved that no other assignment has a higher value." : "The solver stopped before it could prove this is the best."}</p>
        </div>}
      </Section>
    </Page>
  );
}
