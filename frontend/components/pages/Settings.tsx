"use client";
import { useCallback, useEffect, useState } from "react";
import { get, send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { usePrefs } from "@/lib/prefs";
import type { Role } from "@/lib/types";
import { Check, Note, Page, Section, Seg, Tag } from "../ui";

interface User { username: string; role: Role; disabled: number }
const ROLES: [Role, string][] = [["observer", "Looks at everything, changes nothing."], ["operator", "Scans footage, reviews candidates, plans and starts missions."], ["commander", "Everything an operator does, plus approvals, scenario and weights."], ["admin", "Manages accounts. Takes no part in decisions."]];

function Accounts() {
  const { act, ask, me } = useApp(), [users, setUsers] = useState<User[]>([]);
  const load = useCallback(() => get<User[]>("/api/users").then(setUsers).catch(() => setUsers([])), []);
  useEffect(() => { void load(); }, [load]);
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (await act(() => send("POST", "/api/users", Object.fromEntries(new FormData(form))), "Account created")) { form.reset(); await load(); }
  }
  return <Section title="Accounts"><div className="cols">
    <ul className="rows">{users.map((u) => <li key={u.username} className="row"><span className="grow"><strong>{u.username}</strong><small>{u.role}</small></span>{u.disabled ? <Tag>Disabled</Tag> : u.username === me.username ? <Tag tone="info">You</Tag> : <button className="btn small" onClick={() => void ask({ title: `Disable ${u.username}?`, text: "The person is signed out at once and cannot come back.", yes: "Disable account", danger: true }).then((ok) => { if (ok) void act(() => send("POST", `/api/users/${encodeURIComponent(u.username)}/disable`), `${u.username} disabled`).then(load); })}>Disable</button>}</li>)}</ul>
    <form className="stack" onSubmit={add}><label className="field"><span>Username</span><input name="username" required minLength={3} maxLength={40} autoComplete="off" /></label><label className="field"><span>Password</span><input name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" /><small>At least 10 characters.</small></label>
      <label className="field"><span>Role</span><select name="role" defaultValue="operator">{ROLES.map(([r]) => <option key={r}>{r}</option>)}</select></label><button className="btn go">Create account</button></form></div></Section>;
}

export function Settings() {
  const { me, can, act, ask, state, go, missions } = useApp(), [prefs, setPrefs] = usePrefs(), running = missions.some((m) => m.status === "active");
  const reset = async () => { if (await ask({ title: "Start a new exercise?", text: `This removes all candidates, incidents, missions and messages of exercise ${state.exercise}, and puts the clock and the teams back to the start. Accounts, uploaded clips and the audit log stay. It cannot be undone.${running ? " A mission is still under way." : ""}`, yes: "Start a new exercise", danger: true })) if (await act(() => send("POST", "/api/exercise"), "New exercise started")) { setPrefs({ checklist: true }); go("/"); } };
  return (
    <Page title="Settings">
      <Section title="Appearance"><div className="stack wide">
        <div className="field"><span>Colours</span><div><Seg label="Colours" value={prefs.theme} options={[["night", "Night"], ["day", "Day"], ["auto", "Like the system"]]} onChange={(theme) => setPrefs({ theme })} /></div><small>Night suits a dark control room. Day is easier to read in sunlight.</small></div>
        <Check label="Move water, rain and propellers" checked={prefs.motion} onChange={(motion) => setPrefs({ motion })} />
        <Check label="Show the first-round checklist on mission control" checked={prefs.checklist} onChange={(checklist) => setPrefs({ checklist })} />
        <p className="hint">These choices are kept in this browser only.</p></div></Section>
      <Section title="Exercise"><div className="stack"><p>This is exercise {state.exercise}. {can("configure") ? "A new one starts empty, at the same hour of the flood." : "Only the commander can start a new one."}</p>{can("configure") && <button className="btn danger" onClick={() => void reset()}>Start a new exercise</button>}</div></Section>
      {can("users") && <Accounts />}
      <Section title="Roles"><table className="tbl"><tbody>{ROLES.map(([r, t]) => <tr key={r}><th scope="row" style={{ width: 120 }}>{r}{r === me.role && <small className="soft">your role</small>}</th><td>{t}</td></tr>)}</tbody></table></Section>
      <Section title="Live positions over MQTT">{state.mqtt ? <p>{state.mqtt.connected ? "Connected" : "Not connected"}. {state.mqtt.accepted} positions accepted, {state.mqtt.rejected} rejected.</p> : <p>Off. Set RESCUEGRID_MQTT_HOST before the start to show team positions from a broker. Without it all positions are simulated.</p>}</Section>
      <Note tone="decide">RescueGrid is a simulation for exercises. It is not tested or approved for real rescue work.</Note>
    </Page>
  );
}
