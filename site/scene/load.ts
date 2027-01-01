import type { City, Grid, Pt } from "@/lib/types";

export interface Recorded {
  world: { width: number; height: number; rows: number; cols: number; cell: number; start: string };
  stages: number[]; rain: number[];
  flood: { step: number; km2: number[]; closed: number[]; roads: number; buildings: number[]; buildingsAll: number; health: number[]; healthAll: number; map: number };
  base: Pt; routes: Record<"vehicle" | "boat", ({ s: number; m: number; wet: number; deep: number; way: number } | null)[]>; ways: Pt[][];
  found: { n: number; score: number; frames: number; from: number; to: number; x: number; y: number; r: number; water: number; kind: "person" | "again" | "nobody"; off: number; true: number | null }[];
  people: { x: number; y: number; z: number; where: "roof" | "water" }[];
  clip: { frames_sampled: number; boxes: number; candidates: number; short_tracks_dropped: number };
  search: { dt: number; swath: number; seconds: number; coverage: number; apart: number; strips: [Pt, Pt][]; drones: { id: string; track: [number, number, number][] }[] };
  answers: { who: string; what: string; status: number; answer: string }[];
  plan: { hash: string; title: string; minutes: number; m: number; wet: number; deep: number; to: string; pts: Pt[]; stage: number };
  health: Pt[];
}
export type Buildings = City["buildings"];
export type Roads = City["roads"];
export interface Twin { grid: Grid; buildings: Buildings; roads: Roads }

let once: Promise<Twin> | null = null;
/** The city as scripts/record.py packed it: elevation and flood grids, then buildings, then roads. */
export function loadTwin(base: string, cells: number): Promise<Twin> {
  return (once ??= (async () => {
    const r = await fetch(`${base}/twin.bin`);
    if (!r.ok || !r.body) throw new Error(`the city did not load (${r.status})`);
    const v = new DataView(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    let at = 0;
    const section = () => { const n = v.getUint32(at, true), from = at + 4; at = from + n; return from; };
    let q = section();
    const raster = () => { const a = new Float32Array(cells); let sum = 0; for (let i = 0; i < cells; i++, q += 2) { sum = (sum + v.getUint16(q, true)) & 65535; a[i] = sum === 65535 ? 1e6 : sum / 100; } return a; };
    const grid = { ground: raster(), hand: raster(), fill: raster(), riverZ: raster() };
    /** Heads of every item first, then all points: the start as high and low byte, the rest as steps. */
    const lines = <T>(head: number, make: (from: number, p: Pt[]) => T): T[] => {
      const from = section(), n = v.getUint32(from, true), out: T[] = [];
      let h = from + 4, d = h + n * (head + 2);
      const total = new Int32Array(n);
      for (let i = 0; i < n; i++) total[i] = v.getUint16(h + i * (head + 2), true);
      for (let i = 0; i < n; i++, h += head + 2) {
        const p: Pt[] = [];
        let x = v.getInt16(d, true) * 256 + v.getInt16(d + 4, true), y = v.getInt16(d + 2, true) * 256 + v.getInt16(d + 6, true);
        d += 8;
        p.push([x / 4, y / 4]);
        for (let k = 1; k < total[i]!; k++, d += 4) { x += v.getInt16(d, true); y += v.getInt16(d + 2, true); p.push([x / 4, y / 4]); }
        out.push(make(h + 2, p));
      }
      return out;
    };
    const buildings = lines(4, (f, p) => ({ p, h: v.getUint16(f, true) / 100, z: v.getUint16(f + 2, true) / 100 }));
    const roads = lines(2, (f, p) => ({ p, s: v.getUint8(f), b: v.getUint8(f + 1) === 1 }));
    return { grid, buildings, roads };
  })());
}
