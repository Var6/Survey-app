/**
 * India time (the programme runs in Bihar). Stored instants are UTC; every
 * "today", "due date" and "deadline" decision is made on the India calendar.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Today's date in India as YYYY-MM-DD. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Calendar parts of an instant, read on the India clock. */
export function istParts(now: Date = new Date()) {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1, // 1–12
    day: d.getUTCDate(),
  };
}

export const isDateStr = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export const isTimeStr = (v: unknown): v is string =>
  typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/**
 * The last India calendar day (YYYY-MM-DD) a dashboard period covers, for
 * "up to <date>" labels. A period that has not ended yet only covers up to
 * today. A past period's end is read from its UTC date: period ends are
 * stored as 23:59:59.999Z (or 18:29:59.999Z, India midnight) on the last
 * day, and both of those fall on that day in UTC.
 */
export function periodLastDay(end: Date, now: Date = new Date()): string {
  return end.getTime() >= now.getTime() ? istToday(now) : end.toISOString().slice(0, 10);
}

/** "29 Nov 2026, 3:05 pm" on the India clock, for "figures as of" lines. */
export function istDateTimeLabel(at: string | Date): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}
