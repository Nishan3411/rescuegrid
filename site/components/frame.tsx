"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Mark } from "@/components/icons";
import { REPO } from "./repo";

const LINKS: [string, string][] = [["/#find", "Check pictures"], ["/#river", "Raise the river"], ["/measurements/", "Measurements"], ["/docs/", "Install"]];

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [open]);
  return (
    <header className="top-site" data-open={open || undefined}>
      <a className="skip-site" href="#main">Skip to content</a>
      <Link href="/" className="wordmark" aria-label="RescueGrid, home"><Mark size={30} /><span>RescueGrid</span></Link>
      <p className="sim-site">Simulation only</p>
      <button type="button" className="btn menu-site" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>{open ? "Close" : "Menu"}</button>
      <nav id="nav" aria-label="Main">
        {LINKS.map(([href, name]) => <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={path === href ? "page" : undefined}>{name}</Link>)}
        <a href={REPO}>Source</a>
      </nav>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot-site">
      <Mark size={44} />
      <div>
        <p>RescueGrid is an open-source portfolio project by Nishant Panchal, built with AI assistance. It must not be used for real rescue decisions. Teams, missions and flights are invented, and the flood is a scenario.</p>
        <p>Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, ODbL. Terrain: Copernicus DEM. Satellite picture: modified Copernicus Sentinel-2 data 2024. Heights are drawn 1.5 times larger. The people in the pictures are cut-outs from <a href={`${REPO}/blob/main/samples/CREDITS.md`}>credited photographs</a> under CC BY 2.0.</p>
      </div>
      <ul>
        <li><Link href="/docs/">Install</Link></li>
        <li><Link href="/measurements/">Measurements</Link></li>
        <li><a href={REPO}>Source code</a></li>
        <li><a href={`${REPO}/blob/main/LICENSE`}>MIT licence</a></li>
      </ul>
    </footer>
  );
}
