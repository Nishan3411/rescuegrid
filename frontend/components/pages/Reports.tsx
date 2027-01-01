"use client";
import { useState } from "react";
import { useApp } from "@/lib/context";
import { plural } from "@/lib/format";
import { sentence, topic } from "@/lib/replay";
import { useApi } from "@/lib/useApi";
import type { AuditLog } from "@/lib/types";
import { Icon } from "../icons";
import { Note, Page, Section, Seg, Tag, csv } from "../ui";

const SIZE = 25;
export function Reports() {
  const { world, missions, detections, incidents, messages } = useApp(), [tab, setTab] = useState<"report" | "log" | "sources">("report"), [who, setWho] = useState(""), [kind, setKind] = useState(""), [page, setPage] = useState(0);
  const { data: log, error } = useApi<AuditLog>("/api/audit?limit=500", `${missions.map((m) => m.status)}${detections.length}${incidents.length}${messages.length}`);
  const rows = (log?.entries ?? []).filter((e) => (!who || e.actor === who) && (!kind || topic(e.action) === kind)), last = Math.max(0, Math.ceil(rows.length / SIZE) - 1), at = Math.min(page, last);
  return (
    <Page title="Reports" about="Everything that was found, decided and done, ready to hand over." end={<><a className="btn" href="/api/report.html" target="_blank" rel="noreferrer">Open alone</a><a className="btn go" href="/api/report.pdf" download><Icon name="download" size={16} />Download PDF</a></>}>
      <Seg label="Part" value={tab} options={[["report", "Report"], ["log", "Audit log"], ["sources", "Sources"]]} onChange={setTab} />
      {error && <Note tone="danger">{error}</Note>}
      {tab === "report" && <iframe className="paper" src="/api/report.html" title="Report of this exercise" />}
      {tab === "log" && log && <Section title={plural(rows.length, "entry", "entries")} end={<Tag tone={log.intact ? "safe" : "danger"}>{log.intact ? "Chain intact" : "Chain broken"}</Tag>}>
        <div className="filters"><label className="field"><span className="sr">Who</span><select value={who} onChange={(e) => { setWho(e.target.value); setPage(0); }}><option value="">Everyone</option>{[...new Set(log.entries.map((e) => e.actor))].map((a) => <option key={a}>{a}</option>)}</select></label>
          <label className="field"><span className="sr">Kind</span><select value={kind} onChange={(e) => { setKind(e.target.value); setPage(0); }}><option value="">Every kind</option>{["Missions", "People", "Search", "Messages", "System"].map((k) => <option key={k}>{k}</option>)}</select></label>
          <button className="btn" onClick={() => csv("rescuegrid-audit-SIMULATION.csv", ["seq", "time_utc", "who", "action", "subject", "detail"], rows.map((e) => [e.seq, e.at, e.actor, e.action, e.subject, JSON.stringify(e.detail)]))}><Icon name="download" size={16} />CSV</button></div>
        <div className="scroll" tabIndex={0} role="group" aria-label="Audit log table"><table className="tbl"><thead><tr><th className="n">No.</th><th>Time (UTC)</th><th>Who</th><th>What</th></tr></thead><tbody>{rows.slice(at * SIZE, (at + 1) * SIZE).map((e) => <tr key={e.seq}><td className="n">{e.seq}</td><td className="num">{e.at.slice(0, 19).replace("T", " ")}</td><td>{e.actor}</td><td>{sentence(e)}<small className="soft num">{e.action}</small></td></tr>)}</tbody></table></div>
        <div className="btns pager"><button className="btn small" disabled={!at} onClick={() => setPage(at - 1)}>Newer</button><span className="small soft">Page {at + 1} of {last + 1}</span><button className="btn small" disabled={at >= last} onClick={() => setPage(at + 1)}>Older</button></div>
        <p className="hint">Entries can only be added. Each holds the fingerprint of the one before, so a changed entry shows up here. Entries cut off from the end would not. The latest 500 are listed.</p></Section>}
      {tab === "sources" && <Section title="Where the data comes from"><ul className="sources">{world.credits.map((c) => <li key={c}>{c}</li>)}<li>Map data as of {world.osm_timestamp.slice(0, 10)}.</li></ul></Section>}
    </Page>
  );
}
