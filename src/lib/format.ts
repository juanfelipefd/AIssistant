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
 * The app's one time zone: what "today" and "this week" mean, everywhere.
 * Bogotá has no DST, so a day is always 24 h and a week always 168 h — code
 * relying on that breaks if this ever becomes a DST zone. The token-budget
 * month (lib/ai.ts) deliberately stays UTC: it's a cost guard, not a
 * behavioral signal.
 */
export const APP_TIME_ZONE = "America/Bogota";

/** The YYYY-MM-DD calendar date of `now` in APP_TIME_ZONE. */
export function localDate(now: Date = new Date()): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Whole days from today (the APP_TIME_ZONE calendar date) to a YYYY-MM-DD
 * date. Negative when the date has passed.
 */
export function daysUntil(isoDate: string, now: Date = new Date()): number {
  const utcMidnight = (date: string) => {
    const [y, m, d] = date.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utcMidnight(isoDate) - utcMidnight(localDate(now))) / 86_400_000);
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
