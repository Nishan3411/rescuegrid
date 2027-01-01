import type { Right } from "./types";

/** map: the map leads, with a panel beside it. split: a working page with the map at its side. desk: no map. */
export type Mode = "map" | "split" | "desk";
export interface PageDef { path: string; name: string; short: string; icon: string; mode: Mode; about: string; key: string; need?: Right }
export interface Group { name: string; pages: PageDef[] }

const p = (path: string, name: string, short: string, icon: string, mode: Mode, key: string, about: string): PageDef => ({ path, name, short, icon, mode, key, about });

export const NAV: Group[] = [
  { name: "Situation", pages: [
    p("/", "Mission control", "Control", "control", "map", "m", "What needs a decision now"),
    p("/twin/", "Digital twin", "Twin", "layers", "map", "t", "Explore the city, the water and the layers"),
    p("/disaster/", "Disaster overview", "Disaster", "wave", "map", "d", "Flooded area, closed roads and hospitals, hour by hour"),
    p("/weather/", "Weather", "Weather", "rain", "map", "w", "Rain, river stage and the forecast experiment"),
  ] },
  { name: "Find", pages: [
    p("/fleet/", "Drone fleet", "Fleet", "drone", "map", "f", "Plan a search and follow the drones"),
    p("/feeds/", "Camera feeds", "Feeds", "camera", "split", "c", "Footage to scan and rendered drone views"),
    p("/review/", "Detection review", "Review", "eye", "map", "v", "Decide on each possible person"),
    p("/satellite/", "Satellite", "Satellite", "satellite", "map", "s", "Real Sentinel images over the twin"),
  ] },
  { name: "Rescue", pages: [
    p("/registry/", "Survivor registry", "Registry", "people", "split", "r", "Everyone found, and where they are now"),
    p("/priority/", "Rescue priority", "Priority", "rank", "map", "p", "Who first, and why"),
    p("/routes/", "Route planning", "Routes", "route", "map", "o", "Truck and boat routes through the flood"),
    p("/allocation/", "Resource allocation", "Teams", "boat", "map", "l", "Which team goes where"),
    p("/approvals/", "Mission approvals", "Approve", "stamp", "map", "a", "Plans that wait for a second person"),
    p("/comms/", "Communications", "Comms", "radio", "split", "e", "Draft messages; nothing is sent"),
  ] },
  { name: "Record", pages: [
    p("/timeline/", "Mission timeline", "Timeline", "timeline", "desk", "i", "Missions and events in scenario time"),
    p("/playback/", "Playback", "Playback", "replay", "map", "b", "Watch this exercise again"),
    p("/reports/", "Reports", "Reports", "report", "desk", "x", "Report, audit log and sources"),
  ] },
];
export const SETTINGS = p("/settings/", "Settings", "Settings", "gear", "desk", ",", "Appearance, accounts and exercise");
export const PAGES: PageDef[] = [...NAV.flatMap((g) => g.pages), SETTINGS];

const tidy = (path: string) => (path.endsWith("/") ? path : `${path}/`);
export const pageAt = (path: string): PageDef => PAGES.find((q) => q.path === tidy(path)) ?? PAGES[0]!;
