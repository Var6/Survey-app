import type { Filter } from "mongodb";
import type { CampDoc, MeetingDoc, UserDoc } from "./models";
import { istToday } from "./time";

/**
 * List filters for planned meetings and camps, shared by each list and its
 * export so the downloaded file is exactly the set on screen (all pages).
 *
 *   status = scheduled | cancelled | completed
 *   when   = upcoming (today onwards, India date) | past (before today)
 *   from / to = YYYY-MM-DD on the planned date
 *   type   = type key (camps)
 */
function commonParts(p: URLSearchParams): Record<string, unknown>[] {
  const and: Record<string, unknown>[] = [];
  const status = p.get("status");
  if (status && ["scheduled", "cancelled", "completed"].includes(status)) and.push({ status });
  const when = p.get("when");
  if (when === "upcoming") and.push({ date: { $gte: istToday() } });
  if (when === "past") and.push({ date: { $lt: istToday() } });
  const from = p.get("from");
  const to = p.get("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) and.push({ date: { $gte: from } });
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) and.push({ date: { $lte: to } });
  return and;
}

/** Office roles see every meeting; a CM sees the ones they organise or are tagged on. */
export function buildMeetingFilter(user: Pick<UserDoc, "_id" | "role">, p: URLSearchParams): Filter<MeetingDoc> {
  const and: Record<string, unknown>[] = [];
  if (user.role === "cm") and.push({ $or: [{ organiserCmId: user._id }, { taggedCmIds: user._id }] });
  and.push(...commonParts(p));
  return (and.length ? { $and: and } : {}) as Filter<MeetingDoc>;
}

/** Office roles see every camp; a CM sees only the camps they are assigned to. */
export function buildCampFilter(user: Pick<UserDoc, "_id" | "role">, p: URLSearchParams): Filter<CampDoc> {
  const and: Record<string, unknown>[] = [];
  if (user.role === "cm") and.push({ assignedCmIds: user._id });
  and.push(...commonParts(p));
  const type = p.get("type");
  if (type) and.push({ typeKey: type });
  return (and.length ? { $and: and } : {}) as Filter<CampDoc>;
}

/** Upcoming lists run soonest first; the past list runs latest first. */
export const scheduleSort = (p: URLSearchParams) =>
  ({ date: p.get("when") === "past" ? -1 : 1, startTime: 1, _id: 1 }) as const;
