"use client";
import { useEffect, useState } from "react";
import { send } from "@/lib/api";
import { pickId, useApp } from "@/lib/context";
import { clock, gridRef, plural } from "@/lib/format";
import type { Message } from "@/lib/types";
import { Icon } from "../icons";
import { Empty, Note, Page, Section, Seg, Slider, Status } from "../ui";

const WHO = [["residents", "Residents"], ["teams", "Teams"], ["hospitals", "Hospitals"]] as const, HOW = [["text", "Text message", 320], ["voice", "Voice call", 600], ["radio", "Radio", 600]] as const;
const START: Record<Message["audience"], [string, string][]> = {
  residents: [["Go up, stay put", "EXERCISE. Water is still rising near you. Go to the highest floor or the roof and wait. Do not walk or drive through water. Hang something bright where a drone can see it."], ["Leave now", "EXERCISE. Water will reach your street within 3 hours. Leave now while the road is dry. Take medicine, papers and water with you."], ["Help is coming", "EXERCISE. A boat is on its way to you. Stay where you are and stay visible. Keep children away from the edge."]],
  teams: [["Hold position", "EXERCISE. All teams hold your position and report the water depth at your wheels or hull."], ["Return to base", "EXERCISE. Finish the current stop, then return to your station."]],
  hospitals: [["Patients on the way", "EXERCISE. Expect patients by boat within the hour. Keep the ambulance bay clear and tell us if water reaches your entrance."]],
};

function Compose({ onDone }: { onDone: () => void }) {
  const { act, pick, setLayers, world } = useApp(), [who, setWho] = useState<Message["audience"]>("residents"), [how, setHow] = useState<Message["channel"]>("text"), [body, setBody] = useState(START.residents[0]![1]), [at, setAt] = useState<[number, number] | null>(null), [radius, setRadius] = useState(500), [busy, setBusy] = useState(false);
  const max = HOW.find(([v]) => v === how)![2], ok = body.trim().length >= 10 && body.trim().length <= max;
  useEffect(() => { setLayers({ rings: at ? [{ x: at[0], y: at[1], r: radius, color: "#38bbea" }] : [] }); }, [at, radius, setLayers]);
  const submit = async () => { setBusy(true); if (await act(() => send("POST", "/api/messages", { audience: who, channel: how, body, ...(at && who === "residents" && { x: at[0], y: at[1], radius }) }), "Draft saved, waiting for approval")) onDone(); setBusy(false); };
  return <Section title="New message"><div className="stack wide">
    <div className="btns"><Seg label="Audience" value={who} options={WHO} onChange={(v) => { setWho(v); setBody(START[v][0]![1]); if (v !== "residents") setAt(null); }} /><Seg label="Channel" value={how} options={HOW.map(([v, l]) => [v, l] as const)} onChange={setHow} /></div>
    <div className="btns" role="group" aria-label="Starting texts">{START[who].map(([n, t]) => <button key={n} className="btn small" onClick={() => setBody(t)}>{n}</button>)}</div>
    <label className="field"><span>Text</span><textarea value={body} onChange={(e) => setBody(e.target.value)} aria-describedby="left" /><small id="left" className={body.trim().length > max ? "over" : ""}>{body.trim().length} of {max} characters. English only: no translation is built in.</small></label>
    {who === "residents" && <div className="stack"><div className="btns" style={{ alignItems: "center" }}><button className="btn" onClick={() => void pick("Click the middle of the area").then((p) => p && setAt(p))}><Icon name="target" size={16} />{at ? `Around ${gridRef(at[0], at[1], world.height)}` : "Limit it to an area"}</button>{at && <button className="link small" onClick={() => setAt(null)}>Whole city</button>}</div>{at && <Slider label="Radius" min={100} max={3000} step={100} unit=" m" value={radius} onChange={setRadius} />}</div>}
    <div className="btns"><button className="btn go" disabled={!ok || busy} onClick={() => void submit()}>Save as a draft</button><button className="btn" onClick={onDone}>Discard</button></div></div></Section>;
}

export function Comms() {
  const { messages, me, can, act, world, selected, select, setLayers, focus, frame } = useApp(), [writing, setWriting] = useState(false), id = pickId(selected, "message"), current = messages.find((m) => m.id === id);
  useEffect(() => { if (!writing) setLayers({ rings: messages.filter((m) => m.x !== null && m.status !== "withdrawn" && (!current || m.id === current.id)).map((m) => ({ x: m.x!, y: m.y!, r: m.radius!, color: m.status === "approved" ? "#3ed49a" : "#ff6a2b" })) }); }, [messages, current, writing, setLayers]);
  useEffect(() => { const c = messages.filter((m) => m.x !== null && m.status !== "withdrawn"); frame(c.flatMap((m) => [[m.x! - m.radius!, m.y! - m.radius!], [m.x! + m.radius!, m.y! + m.radius!]] as [number, number][])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const decide = (m: Message, approve: boolean) => void act(() => send("POST", `/api/messages/${m.id}/decision`, { approve }), approve ? `Message ${m.id} approved. It was not sent.` : `Message ${m.id} withdrawn`);
  return (
    <Page title="Communications" about="Practise what to say, to whom, and who signs it off." end={can("plan") && !writing && <button className="btn go" onClick={() => setWriting(true)}>Write a message</button>}>
      <Note tone="decide">Demonstration. Nothing leaves this computer: RescueGrid has no connection to a phone network, a siren or a radio.</Note>
      {writing && <Compose onDone={() => setWriting(false)} />}
      {!messages.length && !writing && <div style={{ marginTop: 16 }}><Empty title="No messages yet">Write one, and a second person decides whether it would go out.</Empty></div>}
      <ul className="letters">{messages.map((m) => <li key={m.id} data-on={m.id === id || undefined}><header><Icon name={m.channel === "radio" ? "radio" : m.channel === "voice" ? "bell" : "report"} size={17} /><b>For {m.audience}</b><span className="soft small">{HOW.find(([v]) => v === m.channel)?.[1]}, {clock(world.start, m.hour).time}</span><span className="end"><Status value={m.status} label={m.status === "approved" ? "Approved, not sent" : m.status === "draft" ? "Needs approval" : undefined} /></span></header>
        <p>{m.body}</p>
        {m.x !== null && m.y !== null && <p className="small soft"><button className="link" onClick={() => { select(`message-${m.id}`); focus(m.x!, m.y!, (m.radius ?? 500) * 3.2); }}>Within {m.radius} m of {gridRef(m.x, m.y, world.height)}</button>: {plural(m.buildings ?? 0, "building")}, {m.buildings_wet ?? 0} of them in water within two hours. How many people live there is not known.</p>}
        <footer><span className="small soft">Written by {m.created_by}{m.decided_by && `, ${m.status} by ${m.decided_by}`}</span>
          {m.status === "draft" && <span className="btns">{can("approve") && m.created_by !== me.username && <button className="btn go small" onClick={() => decide(m, true)}>Approve</button>}{can("plan") && <button className="btn small" onClick={() => decide(m, false)}>Withdraw</button>}</span>}
          {m.status === "draft" && can("approve") && m.created_by === me.username && <span className="small soft">Someone else has to approve it.</span>}</footer></li>)}</ul>
    </Page>
  );
}
