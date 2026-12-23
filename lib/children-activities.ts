import { ObjectId, type Filter } from "mongodb";
import { HttpError } from "./api";
import type { ChildrenActivityDoc, UserDoc } from "./models";
import { clip } from "./schedule";
import { escapeRe } from "./report-files";

export function parseChildAge(v: unknown): number {
  if (v === null || v === undefined || String(v).trim() === "") throw new HttpError(400, "Enter the child's age");
  const n = Number(String(v).trim());
  if (!Number.isInteger(n) || n < 0 || n > 25) throw new HttpError(400, "The child's age must be a whole number of years");
  return n;
}

export function cleanParentName(v: unknown): string {
  const t = clip(v, 200);
  if (t.length < 2) throw new HttpError(400, "Write the parent's name");
  return t;
}

/** Phone numbers are free text: keep what was typed, trimmed. */
export const cleanPhone = (v: unknown) => clip(v, 30);

/** The evidence a record is missing when it has neither an upload nor a link for the photo or the attendance sheet. */
export const MISSING_EVIDENCE: Filter<ChildrenActivityDoc> = {
  $or: [
    { photoFiles: { $size: 0 }, photoLinks: { $size: 0 } },
    { attendanceFiles: { $size: 0 }, attendanceLinks: { $size: 0 } },
  ],
};

/** One filter for the list, the summary and the exports. A CM only ever sees their own. */
export function buildActivityFilter(
  user: Pick<UserDoc, "_id" | "role">,
  p: URLSearchParams
): Filter<ChildrenActivityDoc> {
  const and: Filter<ChildrenActivityDoc>[] = [];
  if (user.role === "cm") and.push({ cmId: user._id });
  const from = p.get("from");
  const to = p.get("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) and.push({ activityDate: { $gte: from } });
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) and.push({ activityDate: { $lte: to } });
  const settlement = p.get("settlement");
  if (settlement) and.push({ settlementCode: settlement });
  const cm = p.get("cm");
  if (cm && user.role !== "cm") {
    try {
      and.push({ cmId: new ObjectId(cm) });
    } catch {
      /* ignore a malformed id */
    }
  }
  if (p.get("evidence") === "missing") and.push(MISSING_EVIDENCE);
  const q = (p.get("q") || "").trim();
  if (q) {
    const re = { $regex: escapeRe(q), $options: "i" };
    and.push({ $or: [{ parentName: re }, { childName: re }, { phone: re }, { remarks: re }, { communityName: re }, { cmName: re }] });
  }
  return and.length ? { $and: and } : {};
}
