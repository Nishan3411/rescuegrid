import * as THREE from "three";
import type { Grid, Pt } from "../lib/types";

export interface Size { width: number; height: number; rows: number; cols: number; cell: number }

/** Uniforms that every layer shares by reference. */
export interface Shared {
  uTime: { value: number }; uStage: { value: number }; uAhead: { value: number }; uLift: { value: number };
  uFog: { value: THREE.Color }; uFogRange: { value: THREE.Vector2 }; uSun: { value: THREE.Vector3 }; uRain: { value: number };
}
export function sharedUniforms(lift: number): Shared {
  return {
    uTime: { value: 0 }, uStage: { value: 0 }, uAhead: { value: -1 }, uLift: { value: lift }, uFog: { value: new THREE.Color() },
    uFogRange: { value: new THREE.Vector2(9000, 17000) }, uSun: { value: new THREE.Vector3(-0.55, 0.62, -0.5).normalize() }, uRain: { value: 0 },
  };
}
/** Mixed after the conversion to sRGB, so uFog holds an sRGB colour. */
export const HAZE = `
  uniform vec3 uFog; uniform vec2 uFogRange;
  vec3 haze(vec3 c, float dist){ return mix(c, uFog, smoothstep(uFogRange.x, uFogRange.y, dist)); }`;

/**
 * The flood model's rasters, looked up in metres. x is east, y is north; in the
 * scene x is east, y is up and z is south. Mirrors FloodModel on the server.
 */
export class Field {
  readonly size: Size; readonly grid: Grid; readonly lift: number;
  constructor(size: Size, grid: Grid, lift: number) { this.size = size; this.grid = grid; this.lift = lift; }

  cell(x: number, y: number): number {
    const { rows, cols, cell, height } = this.size;
    const c = Math.min(cols - 1, Math.max(0, Math.floor(x / cell)));
    const r = Math.min(rows - 1, Math.max(0, Math.floor((height - y) / cell)));
    return r * cols + c;
  }
  /** Visible bed: the river surface of the elevation data in the channel, ground elsewhere. */
  bed(i: number): number { return this.grid.hand[i] === 0 ? this.grid.riverZ[i]! : this.grid.ground[i]!; }

  private smooth(x: number, y: number, of: (i: number) => number): number {
    const { rows, cols, cell, height } = this.size;
    const u = Math.min(cols - 1.001, Math.max(0, x / cell - 0.5)), v = Math.min(rows - 1.001, Math.max(0, (height - y) / cell - 0.5));
    const c = Math.floor(u), r = Math.floor(v), a = u - c, b = v - r, i = r * cols + c;
    return (of(i) * (1 - a) + of(i + 1) * a) * (1 - b) + (of(i + cols) * (1 - a) + of(i + cols + 1) * a) * b;
  }
  /** Height of the drawn ground, so that objects sit on the mesh. */
  ground(x: number, y: number): number { return this.smooth(x, y, (i) => this.bed(i)); }
  depth(x: number, y: number, stage: number): number {
    const i = this.cell(x, y);
    return this.grid.fill[i]! < stage ? Math.max(0, stage - this.grid.hand[i]!) : 0;
  }
  /** Ground, or the water surface where it is flooded. */
  top(x: number, y: number, stage: number): number {
    const g = this.ground(x, y), i = this.cell(x, y);
    return this.grid.fill[i]! < stage ? Math.max(g, this.grid.riverZ[i]! + stage) : g;
  }
  at(x: number, y: number, h: number): THREE.Vector3 { return new THREE.Vector3(x, h * this.lift, this.size.height - y); }
  on(x: number, y: number, stage: number, up = 0): THREE.Vector3 { return this.at(x, y, this.top(x, y, stage) + up); }

  /** One vertex per raster cell. */
  sheet(heightOf: (i: number) => number, attributes: Record<string, (i: number) => number> = {}): THREE.BufferGeometry {
    const { rows, cols, cell, height, width } = this.size, n = rows * cols;
    const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    const extra = Object.entries(attributes).map(([name, f]) => [name, f, new Float32Array(n)] as const);
    for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
      const x = (c + 0.5) * cell, z = (r + 0.5) * cell;
      pos.set([x, heightOf(i) * this.lift, z], i * 3);
      uv.set([x / width, 1 - z / height], i * 2);
      for (const [, f, a] of extra) a[i] = f(i);
    }
    const idx = new Uint32Array((rows - 1) * (cols - 1) * 6);
    let k = 0;
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      idx.set([a, a + cols, a + 1, a + 1, a + cols, a + cols + 1], k);
      k += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    for (const [name, , a] of extra) g.setAttribute(name, new THREE.BufferAttribute(a, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  }
}

/** A repeatable random sequence. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Points along a line, never further apart than ``step`` metres. */
export function densify(pts: Pt[], step: number): Pt[] {
  const out: Pt[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}
