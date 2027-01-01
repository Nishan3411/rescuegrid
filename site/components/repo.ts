import type { Recorded } from "~/scene/load";
import raw from "~/data/recorded.json";

export const REPO = "https://github.com/Nishan3411/rescuegrid";
export const BASE = process.env.NEXT_PUBLIC_BASE ?? "";
/** Everything here was written by scripts/record.py from the running program. */
export const data = raw as unknown as Recorded;
