"use client";
import Link from "next/link";
import { useEffect, useMemo } from "react";
import { useApp } from "@/lib/context";
import { live, missionLine, people } from "@/lib/domain";
import { clock, gridRef, plural } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { Icon } from "../icons";
import { Facts, Page, Section, Status } from "../ui";

interface Todo { id: string; icon: string; title: string; text: string; run: () => void }

export function Control() {
  const app = useApp(), { detections, incidents, missions, messages, teams, state, clips, world, me, can, go, setLayers, focus, follow } = app;
  const [prefs, setPrefs] = usePrefs();
  const pending = detections.filter((d) => d.status === "pending"), open = incidents.filter((i) => i.status === "open"), free = teams.filter((t) => t.state === "available");
  useEffect(() => { setLayers({ routes: missions.filter(live).flatMap(missionLine) }); }, [missions, setLayers]);

  const todo = useMemo<Todo[]>(() => {
    const out: Todo[] = [];
    for (const m of state.missions) if (m.held) out.push({ id: `h${m.id}`, icon: "warn", title: `Mission ${m.id} is holding`, text: `${m.held}. Wait for the water to fall, or abort and plan again.`, run: () => go("/approvals/", `mission-${m.id}`) });
    if (pending.length) out.push({ id: "d", icon: "eye", title: `${plural(pending.length, "candidate")} to review`, text: can("verify") ? "A candidate counts only after a person confirms it." : "Waiting for an operator.", run: () => go("/review/", `detection-${pending[0]!.id}`) });
    for (const m of missions) {
      if (m.status === "pending") out.push({ id: `m${m.id}`, icon: "stamp", title: m.title, text: m.created_by === me.username ? "You planned this. Someone else has to approve it." : can("approve") ? `Planned by ${m.created_by}. Check the route and decide.` : "Waiting for the commander.", run: () => go("/approvals/", `mission-${m.id}`) });
      if (m.status === "approved") out.push({ id: `s${m.id}`, icon: "play", title: `Mission ${m.id} can start`, text: `Approved by ${m.approved_by}. The route is checked again at the start.`, run: () => go("/approvals/", `mission-${m.id}`) });
    }
    if (open.length && free.length) out.push({ id: "p", icon: "boat", title: `${plural(open.length, "incident")} without a team`, text: `${plural(free.length, "team")} free. Plan who goes where.`, run: () => go("/allocation/") });
    for (const m of messages) if (m.status === "draft") out.push({ id: `c${m.id}`, icon: "radio", title: `Message for ${m.audience} waits for approval`, text: m.body, run: () => go("/comms/", `message-${m.id}`) });
    return out;
  }, [state.missions, pending, missions, messages, open.length, free.length, me.username, can, go]);

  const steps: [string, boolean, string, string][] = [
    ["Scan the synthetic flight for people", clips.some((c) => c.status === "done"), "/feeds/", "operator"], ["Review the candidates", detections.length > 0 && !pending.length, "/review/", "operator"],
    ["Plan which team goes where", missions.some((m) => m.kind === "rescue"), "/allocation/", "operator"], ["Approve the plan as a second person", missions.some((m) => m.kind === "rescue" && m.approved_by), "/approvals/", "commander"],
    ["Start the mission and follow it", missions.some((m) => m.kind === "rescue" && ["active", "completed"].includes(m.status)), "/approvals/", "operator"]];
  const next = steps.findIndex(([, d]) => !d), f = state.flood;
  const chain: [string, number, string][] = [["Candidates", pending.length, "decide"], ["Waiting", people(incidents, "open"), "danger"], ["Assigned", people(incidents, "assigned"), "danger"], ["On board", people(incidents, "on_board"), "info"], ["In hospital", people(incidents, "delivered"), "safe"]];

  return (
    <Page title="Mission control" about={todo.length ? `${plural(todo.length, "thing")} ${todo.length === 1 ? "waits" : "wait"} for a person.` : "Nothing waits for a decision."}>
      <ol className="chain" aria-label="From candidate to hospital">{chain.map(([l, n, tone]) => <li key={l} className={n ? tone : ""}><b key={n}>{n}</b><span>{l}</span></li>)}</ol>

      {todo.length > 0 && <Section title="Waits for a decision">
        <ul className="rows todo">{todo.map((t) => <li key={t.id}><button className="row" onClick={t.run}><Icon name={t.icon} /><span className="grow"><strong>{t.title}</strong><small className="clip">{t.text}</small></span><Icon name="chevron" size={16} /></button></li>)}</ul>
      </Section>}

      {prefs.checklist && next >= 0 && <Section title="A first round" end={<button className="link small" onClick={() => setPrefs({ checklist: false })}>Hide</button>}>
        <ol className="steps5">{steps.map(([t, done, to, who], i) => <li key={t} data-state={done ? "done" : i === next ? "next" : "later"}><span className="n">{done ? <Icon name="check" size={14} /> : i + 1}</span>
          {i === next ? <Link className="link" href={to} prefetch={false}>{t}</Link> : <span>{t}</span>}<small>{done ? "done" : who}</small></li>)}</ol>
      </Section>}

      <Section title="Flood now" end={<Link className="link small" href="/disaster/" prefetch={false}>Hour by hour</Link>}>
        <Facts items={[["Under water", <>{f.flooded_km2} <small>km²</small></>], ["River stage", <>{state.stage.toFixed(1)} <small>m</small></>], ["Roads closed", <>{f.roads_impassable_km} <small>km</small></>], ["Deepest", <>{f.max_depth_m} <small>m</small></>]]} />
      </Section>

      <Section title="Teams" end={<Link className="link small" href="/allocation/" prefetch={false}>Assign teams</Link>}>
        <ul className="rows">{teams.map((t) => {
          const l = state.teams.find((x) => x.id === t.id), x = l?.x ?? t.x, y = l?.y ?? t.y, run = state.missions.find((m) => m.id === t.mission_id);
          return <li key={t.id}><button className="row" onClick={() => (t.state === "active" ? follow(`team-${t.id}`) : focus(x, y, 700))}><Icon name={t.mode === "boat" ? "boat" : "truck"} />
            <span className="grow"><strong>{t.name}</strong><small>{gridRef(x, y, world.height)}, {t.seats} seats{l?.source === "mqtt" ? ", position from MQTT" : ""}</small>{run && <progress max={run.total} value={run.elapsed} aria-label={`Mission ${run.id} progress`} />}</span>
            {l?.held ? <Status value="pending" label="Holding" /> : <Status value={t.state} label={t.state === "pending" ? "Plan waits" : undefined} />}</button></li>; })}</ul>
        <p className="hint" style={{ marginTop: 10 }}>The stations are real places from OpenStreetMap. The crews are invented for this exercise, which began at {clock(world.start, 62).time} on {clock(world.start, 62).day}.</p>
      </Section>
    </Page>
  );
}
