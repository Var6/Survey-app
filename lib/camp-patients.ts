import { ObjectId, type Filter } from "mongodb";
import { HttpError } from "./api";
import type { CampPatientDoc, UserDoc } from "./models";
import { clip } from "./schedule";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const SEX_LABEL: Record<string, string> = { M: "Male", F: "Female", Other: "Other" };

/** The fields MIS / Director / PM can edit on one patient (keys only — these go to history and the audit trail). */
export const PATIENT_FIELDS = [
  "name", "phone", "age", "sex", "highRisk", "issue", "xrayScreening", "bp",
  "completed", "followUpRequired", "caseClosed", "note",
] as const;
export type PatientField = (typeof PATIENT_FIELDS)[number];

const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

function parseBool(v: unknown, label: string): boolean {
  if (v === true || v === "true" || v === "yes") return true;
  if (v === false || v === "false" || v === "no") return false;
  throw new HttpError(400, `${label}: choose yes or no`);
}

/**
 * Read the patient fields present in `body`. A field that is present but empty is
 * cleared ($unset); a field that is absent is left alone. Returns the keys touched.
 */
export function readPatientFields(body: Record<string, unknown>) {
  const set: Partial<CampPatientDoc> = {};
  const unset: string[] = [];
  const keys: PatientField[] = [];
  const has = (k: string) => body[k] !== undefined;

  if (has("name")) {
    const n = clip(body.name, 120);
    if (n.length < 1) throw new HttpError(400, "Write the patient's name");
    set.name = n;
    keys.push("name");
  }
  for (const [k, max] of [["phone", 40], ["issue", 300], ["xrayScreening", 60], ["bp", 30], ["note", 200]] as const) {
    if (!has(k)) continue;
    const t = clip(body[k], max);
    if (t) (set as Record<string, unknown>)[k] = t;
    else unset.push(k);
    keys.push(k);
  }
  if (has("age")) {
    if (blank(body.age)) unset.push("age");
    else {
      const n = Number(String(body.age).trim());
      if (!Number.isInteger(n) || n < 0 || n > 120) throw new HttpError(400, "Age must be a whole number between 0 and 120");
      set.age = n;
    }
    keys.push("age");
  }
  if (has("sex")) {
    if (blank(body.sex)) unset.push("sex");
    else if (body.sex === "M" || body.sex === "F" || body.sex === "Other") set.sex = body.sex;
    else throw new HttpError(400, "Sex: choose Male, Female or Other");
    keys.push("sex");
  }
  if (has("highRisk")) {
    if (blank(body.highRisk)) unset.push("highRisk");
    else set.highRisk = parseBool(body.highRisk, "High risk");
    keys.push("highRisk");
  }
  for (const [k, label] of [["completed", "Completed"], ["followUpRequired", "Follow-up required"], ["caseClosed", "Case closed"]] as const) {
    if (!has(k)) continue;
    set[k] = parseBool(body[k], label);
    keys.push(k);
  }
  return { set, unset, keys };
}

/**
 * One filter for the list, the totals and the export. A CM only ever sees patients
 * of their own communities; the office roles see everything.
 * `base` leaves out the search / chip filters, so a totals strip stays the same while filtering.
 */
export function buildPatientFilter(
  user: Pick<UserDoc, "_id" | "role" | "communities">,
  p: URLSearchParams,
  opts: { base?: boolean } = {}
): Filter<CampPatientDoc> {
  const and: Filter<CampPatientDoc>[] = [];
  if (user.role === "cm") and.push({ settlementCode: { $in: user.communities ?? [] } });
  const campId = p.get("campId");
  if (campId) {
    try {
      and.push({ campRecordId: new ObjectId(campId) });
    } catch {
      throw new HttpError(400, "Bad camp id");
    }
  }
  const settlement = p.get("settlement");
  if (settlement) and.push({ settlementCode: settlement });
  if (p.get("unlinked") === "1") and.push({ campRecordId: { $exists: false } });
  if (!opts.base) {
    if (p.get("followUp") === "1") and.push({ followUpRequired: true });
    if (p.get("highRisk") === "1") and.push({ highRisk: true });
    if (p.get("closed") === "1") and.push({ caseClosed: true });
    const q = (p.get("q") || "").trim().slice(0, 80);
    if (q) {
      const re = { $regex: escapeRe(q), $options: "i" };
      and.push({ $or: [{ name: re }, { phone: re }, { issue: re }, { sourceSheet: re }] });
    }
  }
  return and.length ? { $and: and } : {};
}

export function publicCampPatient(r: CampPatientDoc) {
  return {
    id: String(r._id),
    campId: r.campRecordId ? String(r.campRecordId) : null,
    settlementCode: r.settlementCode || null,
    communityName: r.communityName,
    communityAsTyped: r.communityAsTyped ?? null,
    sourceSheet: r.sourceSheet,
    serial: r.serial,
    name: r.name,
    phone: r.phone ?? null,
    age: r.age ?? null,
    sex: r.sex ?? null,
    highRisk: r.highRisk ?? null,
    issue: r.issue ?? null,
    xrayScreening: r.xrayScreening ?? null,
    bp: r.bp ?? null,
    completed: r.completed,
    followUpRequired: r.followUpRequired,
    caseClosed: r.caseClosed,
    note: r.note ?? null,
    source: r.source,
    history: r.history ?? [],
    updatedAt: r.updatedAt,
  };
}

/** Totals for a set of patients (aggregation stage) — one definition for the strip and the export. */
export const PATIENT_TOTALS_GROUP = {
  _id: null,
  patients: { $sum: 1 },
  followUp: { $sum: { $cond: ["$followUpRequired", 1, 0] } },
  highRisk: { $sum: { $cond: [{ $eq: ["$highRisk", true] }, 1, 0] } },
  closed: { $sum: { $cond: ["$caseClosed", 1, 0] } },
  completed: { $sum: { $cond: ["$completed", 1, 0] } },
};
