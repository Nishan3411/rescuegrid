"use client";
import { createContext, useContext } from "react";
import type { RouteLine } from "./scene";
import type { Clip, Detection, Grid, Incident, Me, Mission, Right, State, SurveySim, Team, World } from "./types";

export interface Area { x: number; y: number; width: number; height: number }
export interface MapLayers {
  overlay: string | null;
  routes: RouteLine[];
  survey: { area: Area; sim?: SurveySim; alt: number } | null;
  points: { x: number; y: number; label: string }[];
}
export const NO_LAYERS: MapLayers = { overlay: null, routes: [], survey: null, points: [] };

export interface Shared {
  me: Me;
  can: (r: Right) => boolean;
  world: World;
  grid: Grid;
  state: State;
  clips: Clip[];
  detections: Detection[];
  incidents: Incident[];
  missions: Mission[];
  teams: Team[];
  /** Runs a request, shows its error or success text, and reloads the data. */
  act: (job: () => Promise<unknown>, done?: string) => Promise<boolean>;
  setLayers: (l: Partial<MapLayers>) => void;
  focus: (x: number, y: number, distance?: number) => void;
  /** Ask for one click on the map. Resolves null when cancelled. */
  pick: (prompt: string) => Promise<[number, number] | null>;
  picking: string | null;
  selected: string | null;
  select: (id: string | null) => void;
  open: (panel: string) => void;
}

export const Ctx = createContext<Shared | null>(null);
export function useApp(): Shared {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside of App");
  return c;
}
