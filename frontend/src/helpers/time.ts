/**
 * Event/task timestamps from the backend are UTC epoch seconds. Render them
 * with an explicit "UTC" marker — a bare "14:03:22" reads as local time and
 * silently misleads operators in other timezones.
 */
export function formatUtc(ts: number): string {
  return `${new Date(ts * 1000).toISOString().slice(11, 19)} UTC`;
}

/** Simulation clock (seconds) → H:MM:SS / MM:SS. */
export function formatSimClock(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}
