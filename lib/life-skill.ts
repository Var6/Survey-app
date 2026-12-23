import { ObjectId, type Filter } from "mongodb";
import { HttpError } from "./api";
import type { LifeSkillReportDoc, UserDoc } from "./models";
import { clip } from "./schedule";
import { escapeRe } from "./report-files";

export function cleanTrainer(v: unknown): string {
  const t = clip(v, 200);
  if (t.length < 2) throw new HttpError(400, "Write the name of the trainer / facilitator");
  return t;
}

export function cleanObjectives(v: unknown): string {
  const t = clip(v, 8000);
  if (t.length < 3) throw new HttpError(400, "Write the training objectives and topics covered");
  return t;
}

/** Neither an upload nor a link for the attendance sheet or for the group photo. */
export const MISSING_EVIDENCE: Filter<LifeSkillReportDoc> = {
  $or: [
    { photoFiles: { $size: 0 }, photoLinks: { $size: 0 } },
    { attendanceFiles: { $size: 0 }, attendanceLinks: { $size: 0 } },
  ],
};

/** One filter for the list, the summary and the exports. A CM only ever sees their own. */
export function buildLifeSkillFilter(
  user: Pick<UserDoc, "_id" | "role">,
  p: URLSearchParams
): Filter<LifeSkillReportDoc> {
  const and: Filter<LifeSkillReportDoc>[] = [];
  if (user.role === "cm") and.push({ cmId: user._id });
  const from = p.get("from");
  const to = p.get("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) and.push({ reportDate: { $gte: from } });
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) and.push({ reportDate: { $lte: to } });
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
    and.push({ $or: [{ objectives: re }, { challenges: re }, { trainerName: re }, { communityName: re }, { cmName: re }] });
  }
  return and.length ? { $and: and } : {};
}
