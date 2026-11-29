import { ObjectId } from "mongodb";
import type { ReportPeriod, Role, UserDoc } from "@/lib/models";

const PERIODS: ReportPeriod[] = ["daily", "weekly", "monthly"];
/** Roles that may read other people's field reports. Everyone else sees their own. */
const READ_ALL: Role[] = ["director", "mis", "programme_manager"];

const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isMonth = (v: string | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** UTC midnight of a "YYYY-MM-DD" day, plus `add` days — periodDate is stored at UTC midnight. */
function dayBound(key: string, add = 0): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + add));
}

/**
 * One filter for field reports (the `reports` collection), shared by the list
 * and the Excel export so the two always agree.
 *
 * Visibility: the Director, MIS and Programme Manager read everyone's; any
 * other role (and anyone passing mine=1) gets only their own.
 *
 * Filters: period, role (cm | pm), cm (author id — `mobiliserId` still works
 * for old links), from / to (YYYY-MM-DD) or month (YYYY-MM) on the report
 * date, and settlement (a community code the day's work covered).
 */
export function buildReportFilter(
  user: Pick<UserDoc, "_id" | "role">,
  params: URLSearchParams
): Record<string, unknown> {
  const filter: Record<string, unknown> = {};

  if (!READ_ALL.includes(user.role) || params.get("mine") === "1") {
    filter.mobiliserId = user._id;
  } else {
    const cm = params.get("cm") || params.get("mobiliserId");
    if (cm) {
      try {
        filter.mobiliserId = new ObjectId(cm);
      } catch {
        /* ignore a malformed id */
      }
    }
  }

  const period = params.get("period");
  if (period && PERIODS.includes(period as ReportPeriod)) filter.period = period;

  // Author-role filter: legacy reports (no authorRole) are all CM reports.
  const role = params.get("role");
  if (role === "cm") {
    filter.$or = [{ authorRole: "cm" }, { authorRole: { $exists: false } }];
  } else if (role === "pm") {
    filter.authorRole = "programme_manager";
  }

  const from = params.get("from");
  const to = params.get("to");
  const month = params.get("month");
  if (isDay(from) || isDay(to)) {
    const range: Record<string, Date> = {};
    if (isDay(from)) range.$gte = dayBound(from);
    if (isDay(to)) range.$lt = dayBound(to, 1);
    filter.periodDate = range;
  } else if (isMonth(month)) {
    const [y, m] = month.split("-").map(Number);
    filter.periodDate = { $gte: new Date(Date.UTC(y, m - 1, 1)), $lt: new Date(Date.UTC(y, m, 1)) };
  }

  // Daily reports list the communities worked that day as codes.
  const settlement = params.get("settlement");
  if (settlement) filter["data.settlements_worked"] = settlement;

  return filter;
}

/** The daily-report screen and its Excel: always period=daily. */
export function buildDailyFilter(
  user: Pick<UserDoc, "_id" | "role">,
  params: URLSearchParams
): Record<string, unknown> {
  return { ...buildReportFilter(user, params), period: "daily" };
}
