"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp } from "@/lib/context";
import { NAV, SETTINGS, pageAt } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { Icon } from "../icons";

/** Things that wait for a person, by page. */
export function useWaiting(): Record<string, number> {
  const { detections, missions, messages } = useApp();
  return {
    "/review/": detections.filter((d) => d.status === "pending").length,
    "/approvals/": missions.filter((m) => m.status === "pending" || m.status === "approved").length,
    "/comms/": messages.filter((m) => m.status === "draft").length,
  };
}
export function Rail() {
  const here = pageAt(usePathname()).path, waiting = useWaiting(), [prefs, setPrefs] = usePrefs();
  return (
    <nav className="rail" aria-label="Pages">
      {NAV.map((g) => (
        <div key={g.name}><h2>{g.name}</h2>
          <ul>{g.pages.map((p) => <li key={p.path}><Link href={p.path} prefetch={false} aria-current={p.path === here ? "page" : undefined} title={prefs.rail ? undefined : p.name}><Icon name={p.icon} size={18} /><span className="label">{p.name}</span>
            {waiting[p.path] ? <span className="count" aria-label={`${waiting[p.path]} waiting`}>{waiting[p.path]}</span> : null}</Link></li>)}</ul></div>))}
      <div className="foot">
        <ul><li><Link href={SETTINGS.path} prefetch={false} aria-current={SETTINGS.path === here ? "page" : undefined} title={prefs.rail ? undefined : "Settings"}><Icon name="gear" size={18} /><span className="label">Settings</span></Link></li></ul>
        <button onClick={() => setPrefs({ rail: !prefs.rail })} aria-expanded={prefs.rail} aria-label={prefs.rail ? "Collapse the navigation" : "Expand the navigation"}><Icon name={prefs.rail ? "back" : "chevron"} size={18} /><span className="label">Collapse</span></button>
      </div>
    </nav>
  );
}
const TABS = ["/", "/review/", "/priority/", "/approvals/"];
export function TabBar({ onMore }: { onMore: () => void }) {
  const here = pageAt(usePathname()).path, waiting = useWaiting();
  return (
    <nav className="tabbar" aria-label="Main pages">
      {TABS.map((t) => { const p = pageAt(t); return <Link key={t} href={t} prefetch={false} aria-current={here === t ? "page" : undefined}><Icon name={p.icon} />{p.short}{waiting[t] ? <span className="count">{waiting[t]}</span> : null}</Link>; })}
      <button onClick={onMore} aria-current={TABS.includes(here) ? undefined : "page"}><Icon name="menu" />All pages</button>
    </nav>
  );
}
