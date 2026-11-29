/**
 * Reporting-month helpers. No database imports, so both the form and the
 * server routes can use them.
 */

import { istParts } from "@/lib/time";

/**
 * The month a monthly report is about by default: the one that just finished.
 * Reports are filed after the month ends and are due on the 4th (see
 * ./deadline.ts), so opening the form in October should offer September.
 * Worked out on the India calendar, so on the night of the 31st it is already
 * the new month for the people filing.
 */
export function defaultReportMonth(now: Date = new Date()): string {
  const { year, month } = istParts(now);
  // Day 1 of the previous month; Date.UTC rolls month 0 back to December.
  return monthKey(new Date(Date.UTC(year, month - 2, 1)));
}

/**
 * True when a report can be filed for `key`: the month has ended on the India
 * calendar. The current (unfinished) month and any future month are refused,
 * so a month's report always holds that whole month's work.
 */
export function isFileableMonth(key: string, now: Date = new Date()): boolean {
  return isMonthKey(key) && key <= defaultReportMonth(now);
}

export function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "2026-09" → "September 2026" (or "सितंबर 2026" with lang "hi") */
export function monthLabel(key: string, lang: "en" | "hi" = "en"): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return key;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return d.toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "2026-09" → "सितंबर 2026" */
export function monthLabelHi(key: string): string {
  return monthLabel(key, "hi");
}

/**
 * "1–30 September 2026" / "1–30 सितंबर 2026" for a stored monthStart. Read
 * with UTC getters only: monthEnd is stored as 23:59:59.999Z on the last day,
 * which an India-time formatter shows as the 1st of the NEXT month — so the
 * range is worked out here and monthEnd is never formatted.
 */
export function monthRangeLabel(monthStart: Date | string, lang: "en" | "hi" = "en"): string {
  const d = new Date(monthStart);
  if (Number.isNaN(d.getTime())) return "";
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const name = first.toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", {
    month: "long",
    timeZone: "UTC",
  });
  return `1–${lastDay} ${name} ${first.getUTCFullYear()}`;
}

/**
 * The months an author can file for: the last `n` FINISHED months, newest
 * first, on the India calendar — the current month is never offered.
 */
export function recentMonths(n = 6, now: Date = new Date()): string[] {
  const out: string[] = [];
  const d = new Date(`${defaultReportMonth(now)}-01T00:00:00Z`);
  for (let i = 0; i < n; i++) {
    out.push(monthKey(d));
    d.setUTCMonth(d.getUTCMonth() - 1);
  }
  return out;
}

/** "YYYY-MM" with a real month number — rejects 2026-00 and 2026-13. */
export function isMonthKey(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}
