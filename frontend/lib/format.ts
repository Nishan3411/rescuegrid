export const minutes = (s: number): string => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
};
export const km = (m: number): string => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
export const pct = (v: number, digits = 0): string => `${(v * 100).toFixed(digits)} %`;
export const words = (s: string): string => s.replaceAll("_", " ");
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const DAY = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
export function clock(start: string, hour: number): { day: string; time: string } {
  const d = new Date(new Date(start).getTime() + hour * 3_600_000);
  return { day: DAY.format(d), time: TIME.format(d) };
}

/**
 * Short place name on the map: a letter for the kilometre from the west, a
 * number for the kilometre from the north, then hundreds of metres east and
 * south inside that square. "F2-61" is 600 m east and 100 m south in F2.
 */
export function gridRef(x: number, y: number, height: number): string {
  const e = Math.max(0, x), s = Math.max(0, height - y);
  return `${String.fromCharCode(65 + Math.floor(e / 1000))}${Math.floor(s / 1000) + 1}-${Math.floor((e % 1000) / 100)}${Math.floor((s % 1000) / 100)}`;
}
