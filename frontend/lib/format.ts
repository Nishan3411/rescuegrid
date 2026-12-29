export const minutes = (s: number): string => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
};
export const km = (m: number): string => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
export const pct = (v: number, digits = 0): string => `${(v * 100).toFixed(digits)} %`;
export const words = (s: string): string => s.replaceAll("_", " ");

const DAY = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
export function clock(start: string, hour: number): { day: string; time: string } {
  const d = new Date(new Date(start).getTime() + hour * 3_600_000);
  return { day: DAY.format(d), time: TIME.format(d) };
}
