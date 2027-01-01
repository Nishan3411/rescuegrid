"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { send } from "@/lib/api";
import { useApp } from "@/lib/context";
import { gridRef } from "@/lib/format";
import { NAV, PAGES, SETTINGS } from "@/lib/nav";
import { useDay, usePrefs } from "@/lib/prefs";
import { Icon } from "../icons";
import { Modal, statusName } from "../ui";

interface Item { id: string; group: string; icon: string; name: string; side: string; run: () => void; find: string }

const KEYS: [string, string][] = [["⌘K or /", "Search and commands"], ["?", "This list"], ["[", "Collapse the navigation"], ["]", "Hide the panel beside the map"], ["Arrows, + and −", "Move and zoom the focused map"], ["Home", "Whole map, when the map has focus"],
  ["C and R", "On the review page: confirm, or reject"], ["J and K", "On the review page: next, previous"], ["Esc", "Close, or cancel a map click"]];

export function Commands({ mode, onClose, togglePanel }: { mode: "search" | "keys"; onClose: () => void; togglePanel: () => void }) {
  const app = useApp(), { incidents, missions, detections, teams, city, world, state, can } = app;
  const [prefs, setPrefs] = usePrefs(), day = useDay(), [q, setQ] = useState(""), [on, setOn] = useState(0), list = useRef<HTMLUListElement>(null);

  const all = useMemo<Item[]>(() => {
    const out: Item[] = [], add = (group: string, id: string, icon: string, name: string, side: string, run: () => void, extra = "") => out.push({ group, id, icon, name, side, run, find: `${name} ${side} ${extra}`.toLowerCase() });
    for (const g of [...NAV, { name: "", pages: [SETTINGS] }]) for (const p of g.pages) add("Pages", `p${p.path}`, p.icon, p.name, p.about, () => app.go(p.path));
    add("Commands", "c-theme", day ? "moon" : "sun", day ? "Use the night colours" : "Use the day colours", "", () => setPrefs({ theme: day ? "night" : "day" }), "theme dark light");
    add("Commands", "c-flat", "layers", prefs.flat ? "Show the map in 3D" : "Show the map flat, in 2D", "", () => setPrefs({ flat: !prefs.flat }));
    add("Commands", "c-panel", "panel", "Show or hide the panel", "]", togglePanel);
    if (can("plan")) add("Commands", "c-run", state.running ? "pause" : "play", state.running ? "Pause the exercise clock" : "Run the exercise clock", `${state.speed}×`, () => void app.act(() => send("POST", "/api/clock", { running: !state.running })));
    add("Commands", "c-pdf", "download", "Download the report as PDF", "", () => { location.href = "/api/report.pdf"; });
    add("Commands", "c-out", "out", "Sign out", app.me.username, app.signOut);
    for (const i of incidents) add("Incidents", `i${i.id}`, "people", `Incident ${i.id}, ${i.people} ${i.people === 1 ? "person" : "people"}`, `${gridRef(i.x, i.y, world.height)}, ${statusName(i.status).toLowerCase()}`, () => { app.go("/registry/", `incident-${i.id}`); app.focus(i.x, i.y, 600); }, i.note);
    for (const m of missions) add("Missions", `m${m.id}`, m.kind === "survey" ? "drone" : "boat", m.title, `Mission ${m.id}, ${statusName(m.status).toLowerCase()}`, () => app.go("/approvals/", `mission-${m.id}`));
    for (const d of detections.filter((x) => x.status === "pending")) add("Candidates", `d${d.id}`, "eye", `Candidate ${d.id}`, `score ${d.score.toFixed(2)}`, () => app.go("/review/", `detection-${d.id}`));
    for (const t of teams) add("Teams", `t${t.id}`, t.mode === "boat" ? "boat" : "truck", t.name, statusName(t.state).toLowerCase(), () => app.go("/allocation/", `team-${t.id}`));
    for (const p of city.pois.filter((x) => x.name)) add("Places", `o${p.id}`, "pin", p.name, `${p.kind.replaceAll("_", " ")}, ${gridRef(p.x, p.y, world.height)}`, () => { app.go("/twin/"); setTimeout(() => app.focus(p.x, p.y, 500), 250); });
    return out;
  }, [app, incidents, missions, detections, teams, city, world, state.running, state.speed, can, day, prefs.flat, setPrefs, togglePanel]);

  const text = q.trim().toLowerCase(), cell = /^([a-f])([1-7])(?:-?(\d)(\d))?$/i.exec(text);
  const found = useMemo(() => {
    const words = text.split(/\s+/).filter(Boolean), hits = all.filter((i) => words.every((w) => i.find.includes(w)));
    const some = text ? hits.sort((a, b) => Number(b.name.toLowerCase().startsWith(text)) - Number(a.name.toLowerCase().startsWith(text))).slice(0, 40) : hits.filter((i) => i.group === "Pages" || i.group === "Commands");
    if (cell) {
      const x = (cell[1]!.toLowerCase().charCodeAt(0) - 97) * 1000 + (cell[3] ? Number(cell[3]) * 100 + 50 : 500), y = world.height - ((Number(cell[2]) - 1) * 1000 + (cell[4] ? Number(cell[4]) * 100 + 50 : 500));
      some.unshift({ id: "grid", group: "Map", icon: "target", name: `Go to grid square ${text.toUpperCase()}`, side: "on the map", find: "", run: () => { app.go("/twin/"); setTimeout(() => app.focus(x, y, cell[3] ? 450 : 1800), 250); } });
    }
    const order = ["Map", "Pages", "Commands", "Incidents", "Missions", "Candidates", "Teams", "Places"];
    return some.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, text]);
  useEffect(() => { setOn(0); }, [text]);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [on]);
  const run = (i: Item | undefined) => { if (i) { onClose(); i.run(); } };

  if (mode === "keys") return (
    <Modal label="Keyboard shortcuts" className="box" onClose={onClose}><h2>Keyboard shortcuts</h2>
      <div className="scroll" style={{ maxHeight: "60vh" }} tabIndex={0} role="group" aria-label="Shortcuts"><table className="tbl"><tbody>{KEYS.map(([k, v]) => <tr key={k}><th scope="row">{v}</th><td className="n"><kbd>{k}</kbd></td></tr>)}
        {PAGES.map((p) => <tr key={p.path}><th scope="row">{p.name}</th><td className="n"><kbd>g</kbd> <kbd>{p.key}</kbd></td></tr>)}</tbody></table></div>
      <p className="btns"><button className="btn" onClick={onClose}>Close</button></p></Modal>);

  return (
    <Modal label="Search and commands" className="cmd" onClose={onClose}>
      <label><Icon name="search" /><span className="sr">Search</span>
        <input data-first role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-activedescendant={found[on] ? `cmd-${found[on].id}` : undefined} value={q} placeholder="Page, incident, team, hospital or grid square such as F2" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setOn((v) => Math.min(found.length - 1, v + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setOn((v) => Math.max(0, v - 1)); } if (e.key === "Enter") { e.preventDefault(); run(found[on]); } }} /></label>
      <ul id="cmd-list" role="listbox" aria-label="Results" ref={list}>
        {!found.length && <li role="option" aria-selected="false" aria-disabled="true">Nothing found. Try a page name, a place or a number.</li>}
        {found.map((i, k) => [
          (k === 0 || found[k - 1]!.group !== i.group) && <li key={`h${i.group}`} role="presentation">{i.group}</li>,
          <li key={i.id} id={`cmd-${i.id}`} role="option" aria-selected={k === on} onPointerMove={() => setOn(k)} onClick={() => run(i)}><Icon name={i.icon} size={18} /><span>{i.name}</span><small>{i.side}</small></li>])}
      </ul>
      <footer><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></footer>
    </Modal>
  );
}
