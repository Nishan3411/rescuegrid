import type { Grid } from "./types.ts";

/** Water depth of one cell. Mirrors FloodModel.depth on the server. */
export function depthAt(grid: Grid, cell: number, stage: number): number {
  return grid.fill[cell]! < stage ? stage - grid.hand[cell]! : 0;
}

export function floodedFraction(grid: Grid, stage: number): number {
  let wet = 0;
  for (let i = 0; i < grid.fill.length; i++) if (grid.fill[i]! < stage) wet++;
  return wet / grid.fill.length;
}

/** Linear interpolation of the hourly stage series, clamped at both ends. */
export function stageAt(stages: number[], hour: number): number {
  if (!stages.length) return 0;
  const h = Math.min(Math.max(hour, 0), stages.length - 1);
  const i = Math.min(Math.floor(h), stages.length - 2);
  if (i < 0) return stages[0]!;
  return stages[i]! + (stages[i + 1]! - stages[i]!) * (h - i);
}

/** Interior triangles of the water sheet: any quad with at least one wet corner. */
export function waterIndex(grid: Grid, rows: number, cols: number, stage: number): Uint32Array {
  const out = new Uint32Array((rows - 1) * (cols - 1) * 6);
  let n = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      if (grid.fill[a]! < stage || grid.fill[b]! < stage || grid.fill[d]! < stage || grid.fill[e]! < stage) {
        out[n++] = a; out[n++] = d; out[n++] = b;
        out[n++] = b; out[n++] = d; out[n++] = e;
      }
    }
  }
  return out.subarray(0, n);
}
