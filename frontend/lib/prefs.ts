"use client";
import { useCallback, useSyncExternalStore } from "react";
import { SHOW, type Show } from "./scene";

export interface Prefs { theme: "night" | "day" | "auto"; motion: boolean; rail: boolean; panel: number; show: Show; flat: boolean; checklist: boolean; views: { name: string; query: string }[] }
const KEY = "rescuegrid.prefs";
const BASE: Prefs = { theme: "night", motion: true, rail: true, panel: 420, show: SHOW, flat: false, checklist: true, views: [] };

let current: Prefs | null = null;
const listeners = new Set<() => void>();
function read(): Prefs {
  if (current) return current;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
    current = { ...BASE, ...raw, show: { ...SHOW, ...raw.show } };
  } catch { current = BASE; }
  return current;
}
export function setPrefs(p: Partial<Prefs>) {
  current = { ...read(), ...p };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private window: keep it for this visit */ }
  if (p.theme) paint();
  for (const l of listeners) l();
}
export function paint() { document.documentElement.dataset.theme = read().theme; }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  return [useSyncExternalStore(subscribe, read, () => BASE), useCallback(setPrefs, [])];
}

function media(query: string) {
  return [(l: () => void) => { const m = matchMedia(query); m.addEventListener("change", l); return () => m.removeEventListener("change", l); }, () => matchMedia(query).matches, () => false] as const;
}
const LIGHT = media("(prefers-color-scheme: light)"), STILL = media("(prefers-reduced-motion: reduce)"), NARROW = media("(max-width: 899px)");
export const useNarrow = () => useSyncExternalStore(...NARROW);
export function useDay(): boolean {
  const [{ theme }] = usePrefs(), light = useSyncExternalStore(...LIGHT);
  return theme === "day" || (theme === "auto" && light);
}
export function useMotion(): boolean {
  const [{ motion }] = usePrefs(), still = useSyncExternalStore(...STILL);
  return motion && !still;
}
