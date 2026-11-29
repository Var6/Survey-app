import { ObjectId } from "mongodb";
import type { UserDoc } from "@/lib/models";
import { isMonthKey } from "./month";

/** The status values a list may ask for. "filed" = everything past draft. */
export const MONTHLY_STATUSES = ["draft", "submitted", "approved", "returned"] as const;
const FILED = ["submitted", "approved", "returned"];

/** First instant of a "YYYY-MM" month, plus `add` months — monthStart is stored at UTC midnight on the 1st. */
function monthBound(key: string, add = 0): Date {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + add, 1));
}

/**
 * One filter rule for monthly reports, shared by the on-screen list, the
 * Excel export and the PDF print view — so what you see, what you download
 * and what you print are always the same set of reports.
 *
 * Visibility: the Director and the MIS Supervisor see every report; a
 * Programme Manager sees their own and (with scope=review) the CM and MIS
 * reports they approve; a Community Mobiliser sees only their own.
 *
 * Filters: authorRole, cm (author id), status (or "filed"), late=1, and the
 * month — one month (month=YYYY-MM) or a range (from / to, both YYYY-MM).
 */
export function buildMonthlyFilter(
  user: UserDoc,
  params: URLSearchParams
): Record<string, unknown> {
  const filter: Record<string, unknown> = {};
  const review = user.role === "programme_manager" && params.get("scope") === "review";

  // "My reports" screens pass mine=1: only the caller's own, whatever their
  // role — the MIS Supervisor can read everything elsewhere, but their own
  // list must not fill up with other people's reports.
  if (params.get("mine") === "1") {
    filter.programmeManagerId = user._id;
  } else if (user.role === "cm") {
    // The MIS Supervisor reads every report (they own reporting and data
    // quality) but cannot approve any — that guard lives in the review route.
    filter.programmeManagerId = user._id;
  } else if (user.role === "programme_manager") {
    if (review) {
      filter.authorRole = { $in: ["cm", "mis"] };
    } else {
      filter.programmeManagerId = user._id;
    }
  }

  const authorRole = params.get("authorRole");
  if (review) {
    // A reviewing PM may narrow to CM or MIS reports, never widen past them.
    if (authorRole === "cm" || authorRole === "mis") filter.authorRole = authorRole;
  } else if (authorRole === "programme_manager") {
    // Legacy documents carry no authorRole — they are all PM reports.
    filter.authorRole = { $in: ["programme_manager", null] };
  } else if (authorRole) {
    filter.authorRole = authorRole;
  }

  // One author's reports ("CM name" filter). Ignored wherever the list is
  // already pinned to the caller, so it can never open someone else's list.
  const cm = params.get("cm");
  if (cm && !filter.programmeManagerId) {
    try {
      filter.programmeManagerId = new ObjectId(cm);
    } catch {
      /* ignore a malformed id */
    }
  }

  const status = params.get("status");
  if (status === "filed") filter.status = { $in: FILED };
  else if ((MONTHLY_STATUSES as readonly string[]).includes(status ?? "")) filter.status = status;

  if (params.get("late") === "1") filter.late = true;

  const month = params.get("month"); // YYYY-MM
  const from = params.get("from"); // YYYY-MM
  const to = params.get("to"); // YYYY-MM
  if (isMonthKey(month)) {
    filter.monthStart = { $gte: monthBound(month), $lt: monthBound(month, 1) };
  } else if (isMonthKey(from) || isMonthKey(to)) {
    const range: Record<string, Date> = {};
    if (isMonthKey(from)) range.$gte = monthBound(from);
    if (isMonthKey(to)) range.$lt = monthBound(to, 1);
    filter.monthStart = range;
  }

  return filter;
}
