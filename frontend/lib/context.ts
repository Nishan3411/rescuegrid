"use client";
import { createContext, useContext } from "react";
import type { RouteLine, Unit } from "./scene";
import type { City, Clip, Detection, Grid, Incident, Me, Message, Mission, Right, State, SurveySim, Team, World } from "./types";

export interface Area { x: number; y: number; width: number; height: number }
/** What the current page draws on the map. Cleared when the page changes. */
export interface MapLayers {
  overlay: string | null;
  routes: RouteLine[];
  survey: { area: Area; sim?: SurveySim; alt: number } | null;
  points: { x: number; y: number; label: string }[];
  rings: { x: number; y: number; r: number; color: string }[];
  /** Replaces the live units and the live hour, for playback. */
  replay: { hour: number; units: Unit[]; labels: Record<string, string>; hidden: string[] } | null;
  /** Hour the map shows instead of now, for looking ahead. */
  hour: number | null;
}
export const NO_LAYERS: MapLayers = { overlay: null, routes: [], survey: null, points: [], rings: [], replay: null, hour: null };

export interface Notice { id: number; tone: string; text: string; at: number }
export interface Ask { title: string; text: string; yes: string; danger?: boolean }

export interface Shared {
  me: Me;
  can: (r: Right) => boolean;
  world: World;
  grid: Grid;
  city: City;
  state: State;
  clips: Clip[];
  detections: Detection[];
  incidents: Incident[];
  missions: Mission[];
  teams: Team[];
  messages: Message[];
  linked: boolean;
  notices: Notice[];
  /** Runs a request, shows its error or success text, and reloads the data. */
  act: (job: () => Promise<unknown>, done?: string) => Promise<boolean>;
  ask: (q: Ask) => Promise<boolean>;
  layers: MapLayers;
  setLayers: (l: Partial<MapLayers>) => void;
  focus: (x: number, y: number, distance?: number) => void;
  /** Moves the map so that all of these are in view. */
  frame: (points: [number, number][]) => void;
  follow: (key: string | null) => void;
  following: string | null;
  feed: (key: string, out: HTMLCanvasElement) => boolean;
  /** Ask for one click on the map. Resolves null when cancelled. */
  pick: (prompt: string) => Promise<[number, number] | null>;
  picking: string | null;
  selected: string | null;
  select: (id: string | null) => void;
  /** Open a page, optionally with something selected on it. */
  go: (path: string, select?: string) => void;
  signOut: () => void;
}

export const Ctx = createContext<Shared | null>(null);
export function useApp(): Shared {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside of the console");
  return c;
}
/** Number at the end of a selection such as "incident-4", or null for another kind. */
export const pickId = (selected: string | null, kind: string): number | null =>
  selected?.startsWith(`${kind}-`) ? Number(selected.slice(kind.length + 1)) : null;
