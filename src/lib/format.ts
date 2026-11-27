// Display helpers shared by server and client components. Pure functions —
// no imports — so they are safe on either side of the boundary.

/** 240 → "4 h", 90 → "1 h 30 min", 45 → "45 min". */
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/**
 * Whole days from today (UTC calendar date, matching the database's
 * current_date) to a YYYY-MM-DD date. Negative when the date has passed.
 */
export function daysUntil(isoDate: string, now: Date = new Date()): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - today) / 86_400_000);
}

export function formatDaysUntil(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** What each relevance weight means. 5 is SPEC §5's wording. */
export const WEIGHT_LABELS: Record<number, string> = {
  1: "Background",
  2: "Low",
  3: "Steady",
  4: "High",
  5: "Drop other things for this",
};
