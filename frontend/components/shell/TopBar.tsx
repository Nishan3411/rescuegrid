"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/context";
import { clock } from "@/lib/format";
import { useDay, usePrefs } from "@/lib/prefs";
import { Icon, Mark } from "../icons";
import { Empty, Side } from "../ui";

export function TopBar({ onSearch, onKeys }: { onSearch: () => void; onKeys: () => void }) {
  const { me, state, world, linked, notices, signOut } = useApp();
  const [, setPrefs] = usePrefs(), day = useDay(), [menu, setMenu] = useState(false), [news, setNews] = useState(false), [seen, setSeen] = useState(0), box = useRef<HTMLDivElement>(null);
  const at = clock(world.start, state.hour), i = Math.floor(state.hour), rising = (state.stages[Math.min(i + 2, state.stages.length - 1)] ?? 0) - state.stage;
  const trend = Math.abs(rising) < 0.05 ? "steady" : rising > 0 ? "rising" : "falling", fresh = notices.length > 0 && notices[0]!.id > seen;
  useEffect(() => {
    if (!menu) return;
    const off = (e: Event) => { if (!(e instanceof KeyboardEvent) ? !box.current?.contains(e.target as Node) : e.key === "Escape") setMenu(false); };
    window.addEventListener("pointerdown", off);
    window.addEventListener("keydown", off);
    return () => { window.removeEventListener("pointerdown", off); window.removeEventListener("keydown", off); };
  }, [menu]);
  return (
    <header className="top">
      <Link href="/" className="brand" aria-label="RescueGrid, mission control"><Mark size={26} /><span>RescueGrid</span></Link>
      <span className="sim hide-s" title="Exercise data. Never use it for real rescue decisions.">Simulation, exercise {state.exercise}</span>
      <button className="find" onClick={onSearch} aria-label="Search and commands"><Icon name="search" size={16} /><span>Search or run a command</span><kbd>⌘K</kbd></button>
      <div className="when" role="group" aria-label="Exercise time">
        <div><strong>{at.time}</strong> <small>{at.day} IST</small></div>
        <span className="stage-m" title="River stage above the elevation data's river surface"><Icon name="wave" size={16} />{state.stage.toFixed(1)} m <small>{trend}</small></span>
      </div>
      <span className={`linkstate ${linked ? "" : "down"}`} role="status">{linked ? "Live" : "Reconnecting"}</span>
      <button className="square" aria-label={fresh ? "Notices, new" : "Notices"} title="Notices" aria-expanded={news} onClick={() => { setNews(true); setSeen(notices[0]?.id ?? 0); }}><Icon name="bell" />{fresh && <span className="dot" />}</button>
      <button className="square hide-s" aria-label={day ? "Use the night colours" : "Use the day colours"} title="Day or night colours" onClick={() => setPrefs({ theme: day ? "night" : "day" })}><Icon name={day ? "moon" : "sun"} /></button>
      <div className="hold" ref={box}>
        <button className="square" aria-label={`Account: ${me.username}`} aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="user" /></button>
        {menu && <div className="menu"><p><strong>{me.username}</strong>Role: {me.role}</p>
          <Link href="/settings/" onClick={() => setMenu(false)}><Icon name="gear" size={17} />Settings</Link>
          <button onClick={() => { setMenu(false); onKeys(); }}><Icon name="keys" size={17} />Keyboard shortcuts</button>
          <button onClick={signOut}><Icon name="out" size={17} />Sign out</button></div>}
      </div>
      {news && <Side title="Notices" onClose={() => setNews(false)}>
        {!notices.length && <Empty title="Nothing yet">Results of your actions and simulated events appear here.</Empty>}
        <ul className="rows">{notices.map((n) => <li key={n.id} className="row"><span className={`mark ${n.tone}`} /><span className="grow">{n.text}<small>{new Date(n.at).toLocaleTimeString("en-GB")}</small></span></li>)}</ul>
      </Side>}
    </header>
  );
}
