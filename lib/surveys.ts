import { ObjectId } from "mongodb";
import { surveysCol, usersCol, type SurveyDoc, type UserDoc } from "./models";
import { settlementLabels } from "./settlements";
import { OFFICE_ROLES } from "./survey-bin";

/** Build a Mongo filter for surveys, scoping CMs to their own records. */
export function buildSurveyFilter(
  user: UserDoc,
  params: URLSearchParams
): Record<string, unknown> {
  const filter: Record<string, unknown> = {};

  if (user.role === "cm") {
    filter.mobiliserId = user._id;
  } else {
    const mob = params.get("mobiliserId");
    if (mob) {
      try {
        filter.mobiliserId = new ObjectId(mob);
      } catch {
        /* ignore */
      }
    }
  }

  const settlement = params.get("settlement");
  if (settlement) filter.settlementCode = settlement;

  const status = params.get("status");
  if (status) filter.status = status;

  const sync = params.get("sync"); // synced | unsynced | failed | pending
  if (sync === "synced") filter["sync.status"] = "synced";
  else if (sync === "unsynced") filter["sync.status"] = { $ne: "synced" };
  else if (sync) filter["sync.status"] = sync;

  // Dashboard drill-downs. These are the SAME conditions the dashboard tiles
  // count with, so a tile and the list it opens always agree.
  const and: Record<string, unknown>[] = [];
  if (params.get("pwd") === "1") {
    // households with at least one person recorded as having a disability
    and.push({ members: { $elemMatch: { member_disability: { $in: ["yes_cert", "yes_no_cert"] } } } });
  }
  if (params.get("escalated") === "1") {
    and.push({ $or: [{ "data.next_action": "escalate" }, { "data.followup_type": "urgent" }] });
  }
  if (and.length) filter.$and = and;

  // Date range on the survey's creation date — the date shown in the list and
  // in the export. Whole India calendar days, both ends included.
  const from = params.get("from");
  const to = params.get("to");
  const range: Record<string, Date> = {};
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) range.$gte = new Date(`${from}T00:00:00+05:30`);
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) range.$lte = new Date(`${to}T23:59:59.999+05:30`);
  if (Object.keys(range).length) filter.createdAt = range;

  return filter;
}

/** Human description of the active filters, for export file names and PDF headers. */
export function describeSurveyFilter(params: URLSearchParams): string[] {
  const out: string[] = [];
  const from = params.get("from");
  const to = params.get("to");
  if (from || to) out.push(`Dates: ${from || "start"} to ${to || "today"}`);
  if (params.get("settlement")) out.push(`Settlement: ${params.get("settlement")}`);
  if (params.get("status")) out.push(`Status: ${params.get("status")}`);
  if (params.get("sync")) out.push(`Sync: ${params.get("sync")}`);
  if (params.get("pwd") === "1") out.push("Households with a person with disability");
  if (params.get("escalated") === "1") out.push("Escalated to Director");
  if (params.get("mobiliserId")) out.push("One mobiliser");
  return out;
}

/** Largest export we will build in one go. Above this we refuse rather than silently cut rows. */
export const EXPORT_MAX_ROWS = 20000;

/** Attach the mobiliser display name to each survey via one batched query. */
export async function attachMobiliserNames(
  surveys: SurveyDoc[]
): Promise<{ survey: SurveyDoc; mobiliserName?: string }[]> {
  const ids = [...new Set(surveys.map((s) => String(s.mobiliserId)))];
  if (ids.length === 0) return [];
  const users = await usersCol();
  const docs = await users
    .find({ _id: { $in: ids.map((i) => new ObjectId(i)) } })
    .toArray();
  const nameById = new Map(docs.map((u) => [String(u._id), u.name]));
  return surveys.map((survey) => ({
    survey,
    mobiliserName: nameById.get(String(survey.mobiliserId)),
  }));
}

export async function surveysCollection() {
  return surveysCol();
}

export interface SurveyDetail {
  id: string;
  householdId: string;
  settlementCode: string;
  settlementLabel: string;
  mobiliserName?: string;
  mobiliserCode?: string;
  status: string;
  formVersion: string;
  data: Record<string, unknown>;
  members: Record<string, unknown>[];
  children_0_3: Record<string, unknown>[];
  children_4_12: Record<string, unknown>[];
  youth_13_24: Record<string, unknown>[];
  gps: { lat: number; lng: number; accuracy?: number } | null;
  images: { key: string; url: string; kind?: string }[];
  sync: { status: string; frappeId?: string };
  submittedAt?: Date;
  /** Set once the completed survey has been edited by the office. */
  lastEditedAt?: Date;
  lastEditedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Load one survey with everything needed for the detail / PDF page.
 * CMs can only see their own surveys; office roles see any.
 */
export async function loadSurveyDetail(
  id: string,
  user: UserDoc
): Promise<SurveyDetail | null> {
  let _id: ObjectId;
  try {
    _id = new ObjectId(id);
  } catch {
    return null;
  }
  const surveys = await surveysCol();
  const survey = await surveys.findOne({ _id });
  if (!survey) return null;
  if (user.role === "cm" && String(survey.mobiliserId) !== String(user._id)) {
    return null;
  }
  const users = await usersCol();
  const mobiliser = await users.findOne({ _id: survey.mobiliserId });
  const labels = await settlementLabels();
  return {
    id: String(survey._id),
    householdId: survey.householdId,
    settlementCode: survey.settlementCode,
    settlementLabel: labels[survey.settlementCode] || survey.settlementCode,
    mobiliserName: mobiliser?.name,
    mobiliserCode: survey.mobiliserCode,
    status: survey.status,
    formVersion: survey.formVersion,
    data: survey.data || {},
    members: survey.members || [],
    children_0_3: survey.children_0_3 || [],
    children_4_12: survey.children_4_12 || [],
    youth_13_24: survey.youth_13_24 || [],
    gps: survey.gps ?? null,
    images: survey.images || [],
    sync: { status: survey.sync?.status || "pending", frappeId: survey.sync?.frappeId },
    submittedAt: survey.submittedAt,
    lastEditedAt: survey.lastEditedAt,
    lastEditedByName: survey.lastEditedBy?.name,
    createdAt: survey.createdAt,
    updatedAt: survey.updatedAt,
  };
}

export interface ResumableSurvey {
  surveyId: string;
  householdId: string;
  values: Record<string, unknown>;
  rows: Record<string, Record<string, unknown>[]>;
  projectId?: string;
  status: string;
  /** ISO time of the stored version — sent back so a stale save is refused. */
  updatedAt: string;
  /** resume = finish an incomplete survey; edit = correct a completed one. */
  mode: "resume" | "edit";
}

function toResumable(survey: SurveyDoc, mode: ResumableSurvey["mode"]): ResumableSurvey {
  const values = { ...(survey.data || {}) };
  // The community is fixed once a survey is complete (it is in the household
  // ID), so the form shows the one on the record.
  if (mode === "edit") values.settlement_name = survey.settlementCode;
  return {
    surveyId: String(survey._id),
    householdId: survey.householdId,
    values,
    rows: {
      household_members: survey.members || [],
      children_0_3: survey.children_0_3 || [],
      children_4_12: survey.children_4_12 || [],
      youth_13_24: survey.youth_13_24 || [],
    },
    projectId: survey.projectId ? String(survey.projectId) : undefined,
    status: survey.status,
    updatedAt: new Date(survey.updatedAt).toISOString(),
    mode,
  };
}

async function findSurvey(id: string): Promise<SurveyDoc | null> {
  let _id: ObjectId;
  try {
    _id = new ObjectId(id);
  } catch {
    return null;
  }
  const surveys = await surveysCol();
  return surveys.findOne({ _id });
}

/**
 * Load an incomplete survey so the form can be re-opened and re-filled.
 * Returns null when the survey is missing, already complete, or the user
 * may not edit it (CMs can only resume their own surveys).
 */
export async function loadResumableSurvey(
  id: string,
  user: UserDoc
): Promise<ResumableSurvey | null> {
  const survey = await findSurvey(id);
  if (!survey || survey.status === "complete") return null;
  if (user.role === "cm" && String(survey.mobiliserId) !== String(user._id)) {
    return null;
  }
  return toResumable(survey, "resume");
}

/**
 * Load any survey the user may change: MIS, Programme Manager and Director can
 * also correct completed surveys (mode "edit"); everyone else gets what
 * loadResumableSurvey allows. The accountant has no survey rights.
 */
export async function loadEditableSurvey(
  id: string,
  user: UserDoc
): Promise<ResumableSurvey | null> {
  if (user.role === "accountant") return null;
  const survey = await findSurvey(id);
  if (!survey) return null;
  if (survey.status !== "complete") {
    if (user.role === "cm" && String(survey.mobiliserId) !== String(user._id)) return null;
    return toResumable(survey, "resume");
  }
  if (!(OFFICE_ROLES as readonly string[]).includes(user.role)) return null;
  return toResumable(survey, "edit");
}
