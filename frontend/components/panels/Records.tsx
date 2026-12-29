"use client";
import { useCallback, useEffect, useState } from "react";
import { get, send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { words } from "@/lib/format";
import type { AuditLog, Role } from "@/lib/types";
import { Notice, Section, Tag } from "../ui";

interface User { username: string; role: Role; disabled: number }

function Users() {
  const { act, me } = useApp();
  const [users, setUsers] = useState<User[]>([]);
  const load = useCallback(() => get<User[]>("/api/users").then(setUsers).catch(() => setUsers([])), []);
  useEffect(() => { void load(); }, [load]);
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    if (await act(() => send("POST", "/api/users", Object.fromEntries(f)), "Account created")) { form.reset(); await load(); }
  }
  return (
    <Section title="Accounts">
      <ul className="rows">{users.map((u) => <li key={u.username} className="row static"><span className="grow">{u.username}<small>{u.role}</small></span>
        {u.disabled ? <Tag tone="off">disabled</Tag> : u.username !== me.username && <button className="btn small" onClick={() => void act(() => send("POST", `/api/users/${encodeURIComponent(u.username)}/disable`), `${u.username} disabled`).then(load)}>Disable</button>}</li>)}</ul>
      <form className="stack" onSubmit={add}>
        <label className="field"><span>Username</span><input name="username" required minLength={3} maxLength={40} autoComplete="off" /></label>
        <label className="field"><span>Password (10 characters or more)</span><input name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" /></label>
        <label className="field"><span>Role</span><select name="role" defaultValue="operator">{["observer", "operator", "commander", "admin"].map((r) => <option key={r}>{r}</option>)}</select></label>
        <button className="btn">Create account</button>
      </form>
    </Section>
  );
}

export function RecordsPanel() {
  const { can, world, missions, detections } = useApp();
  const [log, setLog] = useState<AuditLog | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { get<AuditLog>("/api/audit?limit=80").then(setLog).catch((e: Error) => setError(e.message)); }, [missions, detections]);
  return (
    <>
      <p>The report lists every detection, human decision, approval and simulated mission so far.</p>
      <p className="btns"><a className="btn primary" href="/api/report.pdf" download>Download PDF</a><a className="btn" href="/api/report.html" target="_blank" rel="noreferrer">Open in browser</a></p>
      {error && <Notice tone="bad">{error}</Notice>}
      {log && <Section title="Audit log" aside={<Tag tone={log.intact ? "ok" : "bad"}>{log.intact ? "chain intact" : "chain broken"}</Tag>}>
        <ul className="log">{log.entries.map((e) => <li key={e.seq}><time dateTime={e.at}>{new Date(e.at).toLocaleTimeString("en-GB")}</time><span><strong>{e.actor}</strong> {words(e.action.replace(".", " "))}, {e.subject}</span></li>)}</ul>
        <p className="hint">Times are UTC. Each entry includes the hash of the one before, so a changed entry shows up here.</p>
      </Section>}
      {can("users") && <Users />}
      <Section title="Data sources"><ul className="plain">{world.credits.map((c) => <li key={c}><small>{c}</small></li>)}</ul></Section>
    </>
  );
}
