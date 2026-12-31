import type { ObjectId } from "mongodb";
import {
  caseClosuresCol,
  caseFollowupsCol,
  surveysCol,
  usersCol,
  type CaseClosureDoc,
  type CaseDoc,
  type CaseFollowupDoc,
} from "@/lib/models";
import { findField } from "@/lib/questionnaire";
import { SETTLEMENT_BY_CODE } from "@/lib/questionnaire/settlements";
import { istToday } from "@/lib/time";
import { MODULES, stageLabel, subcategoryLabel, type CaseModule } from "./modules";
import {
  DROPOUT_SUBCATEGORIES,
  OUT_OF_SCHOOL_SUBCATEGORIES,
  SEGMENT_BY_KEY,
} from "./segments";
import { WORKFLOW_LABEL, effectiveWorkflow } from "./workflow";

/**
 * Rows for the case export (app/api/cases/export). The route picks the cases
 * with the same buildCaseFilter the case screens use; this file only turns
 * each case into readable cells — labels, not stored keys.
 */

type Row = Record<string, unknown>;
type Cell = string | number;

export interface CaseExportItem {
  c: CaseDoc;
  cmName: string;
  community: string;
  person: { age: string; sex: string; phone: string };
  /** The case's person in the linked survey (roster or old child/youth list), if found by name. */
  personRow?: Row;
  /** The linked survey's household answers (only the few the export reads). */
  surveyData?: Row;
  lastFollowup?: CaseFollowupDoc;
  closure?: CaseClosureDoc;
}

export interface CaseColumn {
  header: string;
  width: number;
  get: (r: CaseExportItem) => Cell;
}

/* ── Small formatters ─────────────────────────────────────────── */
const IST = 5.5 * 3600e3;
const istDate = (d?: Date | null) =>
  d ? new Date(new Date(d).getTime() + IST).toISOString().slice(0, 10) : "";
const istDateTime = (d?: Date | null) =>
  d ? new Date(new Date(d).getTime() + IST).toISOString().slice(0, 16).replace("T", " ") : "";
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const yesNo = (v: unknown) => {
  const s = str(v).toLowerCase();
  return s === "yes" || s === "true" ? "Yes" : s === "no" || s === "false" ? "No" : str(v);
};

/** Survey answer code(s) → the questionnaire's English option label(s). */
const optionCache = new Map<string, Map<string, string>>();
function optionLabel(field: string | string[], v: unknown): string {
  const fields = Array.isArray(field) ? field : [field];
  const one = (x: unknown) => {
    const code = str(x);
    if (!code) return "";
    for (const f of fields) {
      let m = optionCache.get(f);
      if (!m) {
        m = new Map((findField(f)?.options ?? []).map((o) => [o.code, o.en]));
        optionCache.set(f, m);
      }
      const hit = m.get(code);
      if (hit) return hit;
    }
    return code.replace(/_/g, " ");
  };
  return Array.isArray(v) ? v.map(one).filter(Boolean).join(", ") : one(v);
}

const ROLE: Record<string, string> = {
  director: "Director",
  mis: "MIS",
  programme_manager: "Programme Manager",
  cm: "CM",
};
const CLOSURE_STATUS: Record<CaseClosureDoc["status"], string> = {
  pending: "Pending verification",
  under_review: "Under review",
  approved: "Approved",
  rejected: "Rejected — revision required",
  superseded: "Superseded by a newer request",
};
const CLOSED_VIA: Record<string, string> = {
  review: "Closure verified by reviewers",
  staff: "Closed by staff",
  import: "Closed in the old Google Sheet",
};
const SOURCE: Record<string, string> = {
  survey_auto: "Survey (automatic)",
  manual: "Added by staff",
};

/* ── Groups / segments ───────────────────────────────────────── */
/**
 * The groups a module's cases fall into, in display order. Education and
 * Maternal use the dashboard segments (lib/cases/segments.ts — the same rule
 * as segmentFilter, so a segment sheet holds exactly what the tile counts);
 * the other modules group by case type. Education cases that are neither
 * out-of-school nor dropout are enrolled children with irregular attendance
 * (or another school need), so they get their own "In school" group.
 */
export interface CaseGroup {
  key: string;
  /** Per-row label, e.g. "Dropout", "Pregnant woman". */
  label: string;
  /** Worksheet name. */
  sheet: string;
  /** Segment groups always get a sheet, even when empty. */
  segment: boolean;
}
const SEGMENT_ROW_LABEL: Record<string, string> = {
  out_of_school: "Out-of-school",
  dropout: "Dropout",
  pregnant: "Pregnant woman",
  newborn_mother: "Mother with newborn",
  maternal_unspecified: "Maternal — not classified",
};
const SEGMENT_SHEET: Record<string, string> = {
  out_of_school: "Out of school",
  dropout: "Dropout",
  pregnant: "Pregnant women",
  newborn_mother: "Mothers with newborn",
  maternal_unspecified: "Maternal not classified",
};
const segGroup = (k: string): CaseGroup => ({
  key: k,
  label: SEGMENT_ROW_LABEL[k],
  sheet: SEGMENT_SHEET[k],
  segment: true,
});
const EDU_SEGMENT_SUBS = new Set([...OUT_OF_SCHOOL_SUBCATEGORIES, ...DROPOUT_SUBCATEGORIES]);

export function moduleGroups(m: CaseModule): CaseGroup[] {
  const subs = MODULES[m].subcategories;
  if (m === "maternal") return ["pregnant", "newborn_mother", "maternal_unspecified"].map(segGroup);
  if (m === "education")
    return [
      segGroup("out_of_school"),
      segGroup("dropout"),
      ...subs
        .filter((x) => !EDU_SEGMENT_SUBS.has(x.key))
        .map((x) =>
          x.key === "irregular"
            ? { key: x.key, label: "In school (irregular attendance)", sheet: "In school (irregular)", segment: true }
            : { key: x.key, label: x.label, sheet: x.label, segment: false }
        ),
    ];
  return subs.map((x) => ({ key: x.key, label: x.label, sheet: x.label, segment: false }));
}

/** The group key one case belongs to (see moduleGroups). */
export function caseGroupKey(c: Pick<CaseDoc, "module" | "subcategory" | "segment">): string {
  if (c.module === "maternal") {
    const seg = c.segment ?? null;
    return seg === null || seg === "maternal_unspecified" ? "maternal_unspecified" : seg;
  }
  if (c.module === "education") {
    if (OUT_OF_SCHOOL_SUBCATEGORIES.includes(c.subcategory)) return "out_of_school";
    if (DROPOUT_SUBCATEGORIES.includes(c.subcategory)) return "dropout";
  }
  return c.subcategory;
}

function groupLabel(c: CaseDoc): string {
  const k = caseGroupKey(c);
  return moduleGroups(c.module).find((g) => g.key === k)?.label ?? SEGMENT_ROW_LABEL[k] ?? subcategoryLabel(c.module, c.subcategory);
}

/* ── Module-specific columns ─────────────────────────────────── */
/**
 * The survey answers each module copies onto the case when it is created
 * (lib/cases/derive.ts), with the questionnaire field whose option labels
 * apply. Entitlement "status" depends on the scheme (subcategory).
 */
const ENT_STATUS_FIELD: Record<string, string> = {
  aadhaar: "all_have_aadhaar",
  ration_pds: "has_ration_card",
  ayushman: "has_ayushman_card",
  birth_certificate: "birth_cert_children",
  maternity_benefit: "maternity_benefit_status",
};
type MetaSpec = { key: string; label: string; field: string | string[] | ((c: CaseDoc) => string) };
const META: Record<CaseModule, MetaSpec[]> = {
  health: [
    { key: "health_referral_need", label: "Health referral need", field: "health_referral_need" },
    { key: "details", label: "Health referral details", field: "health_referral_details" },
  ],
  maternal: [
    { key: "pregnancy_month", label: "Pregnancy month", field: "pregnancy_month" },
    { key: "registered", label: "Registered with ASHA / ANM", field: "registered_with_asha_anm" },
    { key: "anc", label: "ANC check-up done", field: "anc_checkup_done" },
    { key: "icds", label: "Linked to Anganwadi / ICDS", field: "icds_linked" },
    { key: "delivery", label: "Planned delivery place", field: "delivery_plan_place" },
    { key: "followup", label: "Maternal follow-up required", field: "maternal_followup_required" },
  ],
  entitlements: [
    { key: "status", label: "Current status", field: (c) => ENT_STATUS_FIELD[c.subcategory] ?? "" },
    { key: "issues", label: "Ration card issues", field: "ration_card_issue" },
    { key: "needs", label: "Pension needed", field: "pension_need" },
    { key: "docs", label: "Other documents needed", field: "other_docs_needed" },
  ],
  education: [
    // `age` goes in the common Age column.
    { key: "status", label: "School status", field: ["child_school_status", "member_school_status_6_18"] },
  ],
  early_childhood: [
    { key: "birth_cert", label: "Birth certificate", field: "child_0_3_birth_certificate" },
    { key: "anganwadi", label: "Anganwadi linked", field: "child_0_3_anganwadi_linked" },
    { key: "immunisation", label: "Immunisation status", field: "child_0_3_immunisation_status" },
    { key: "growth", label: "Growth monitoring", field: "child_0_3_growth_monitoring" },
    { key: "support", label: "Support needed", field: "child_0_3_support_need" },
  ],
  youth: [
    { key: "interest", label: "Interested in youth group", field: "youth_group_interest" },
    { key: "topics", label: "Topics of interest", field: "youth_interest_topics" },
    { key: "status", label: "Current status", field: "youth_status" },
  ],
  women: [
    { key: "topics", label: "Topics needed", field: "women_topics_needed" },
    { key: "time", label: "Preferred time", field: "women_preferred_time" },
    { key: "venue", label: "Safe meeting space", field: "safe_meeting_space" },
  ],
};

/**
 * More about the person, read from the survey the case links to: for a child,
 * class and school; for a mother, check-ups and warning signs. `keys` are
 * questionnaire fields tried in order (current roster first, then the old
 * per-person lists). The survey does not record an expected or actual
 * delivery date — only the pregnancy month (in the Survey columns).
 */
type ExtraSpec = { label: string; from: "person" | "survey"; keys: string[] };
const EXTRA: Partial<Record<CaseModule, ExtraSpec[]>> = {
  education: [
    { label: "Class", from: "person", keys: ["member_current_class", "child_class"] },
    { label: "School name", from: "person", keys: ["school_name"] },
    { label: "Type of school", from: "person", keys: ["member_school_type"] },
    { label: "Last class studied", from: "person", keys: ["member_dropout_last_class"] },
    { label: "Reason for dropout", from: "person", keys: ["member_dropout_reason"] },
    { label: "Reason never enrolled", from: "person", keys: ["member_never_school_reason"] },
    { label: "Why not in school regularly", from: "person", keys: ["reason_not_in_school"] },
  ],
  maternal: [
    { label: "Number of ANC check-ups", from: "survey", keys: ["number_anc"] },
    { label: "Warning sign reported to ASHA / ANM", from: "survey", keys: ["pregnancy_warning_reported"] },
  ],
};
/** Every survey path the EXTRA columns read, for the survey projection. */
export const EXTRA_PERSON_KEYS = [...new Set(Object.values(EXTRA).flatMap((l) => (l ?? []).filter((x) => x.from === "person").flatMap((x) => x.keys)))];
export const EXTRA_SURVEY_KEYS = [...new Set(Object.values(EXTRA).flatMap((l) => (l ?? []).filter((x) => x.from === "survey").flatMap((x) => x.keys)))];

function extraValue(r: CaseExportItem, s: ExtraSpec): string {
  const src = s.from === "person" ? r.personRow : r.surveyData;
  if (!src) return "";
  for (const k of s.keys) {
    const v = src[k];
    if (str(v) || (Array.isArray(v) && v.length)) return optionLabel(k, v);
  }
  return "";
}

const metaValue = (c: CaseDoc, s: MetaSpec) => {
  const field = typeof s.field === "function" ? s.field(c) : s.field;
  const v = (c.meta ?? {})[s.key];
  return field ? optionLabel(field, v) : Array.isArray(v) ? v.map(str).join(", ") : str(v);
};
const fieldValue = (c: CaseDoc, f: (typeof MODULES)[CaseModule]["fields"][number]) => {
  const v = (c.fields ?? {})[f.key];
  return f.type === "yesno" ? yesNo(v) : str(v);
};

/** Columns for one module's own fields: staff-entered case fields, then the survey answers. */
export function moduleColumns(m: CaseModule, prefix = false): CaseColumn[] {
  const def = MODULES[m];
  const p = prefix ? `${def.short}: ` : "";
  return [
    ...def.fields.map((f) => ({
      header: `${p}${f.label}`,
      width: f.type === "textarea" ? 40 : f.type === "date" ? 14 : 22,
      get: (r: CaseExportItem) => (r.c.module === m ? fieldValue(r.c, f) : ""),
    })),
    ...META[m].map((s) => ({
      header: `${p}Survey: ${s.label}`,
      width: 24,
      get: (r: CaseExportItem) => (r.c.module === m ? metaValue(r.c, s) : ""),
    })),
    ...(EXTRA[m] ?? []).map((s) => ({
      header: `${p}Survey: ${s.label}`,
      width: 22,
      get: (r: CaseExportItem) => (r.c.module === m ? extraValue(r, s) : ""),
    })),
  ];
}

/** One readable cell with every module-specific value, for the combined sheet. */
export function detailsText(r: CaseExportItem): string {
  const c = r.c;
  const def = MODULES[c.module];
  if (!def) return "";
  const parts: string[] = [];
  for (const f of def.fields) {
    const v = fieldValue(c, f);
    if (v) parts.push(`${f.label}: ${v}`);
  }
  for (const s of META[c.module] ?? []) {
    const v = metaValue(c, s);
    if (v) parts.push(`Survey — ${s.label}: ${v}`);
  }
  for (const s of EXTRA[c.module] ?? []) {
    const v = extraValue(r, s);
    if (v) parts.push(`Survey — ${s.label}: ${v}`);
  }
  return parts.join("; ");
}

/** Stored keys no column above covers (kept so nothing is silently dropped). */
function otherDetails(c: CaseDoc): string {
  const known = new Set((META[c.module] ?? []).map((s) => s.key));
  if (c.module === "education") known.add("age");
  const fieldKeys = new Set((MODULES[c.module]?.fields ?? []).map((f) => f.key));
  const out: string[] = [];
  for (const [k, v] of Object.entries(c.meta ?? {}))
    if (!known.has(k) && str(v)) out.push(`${k.replace(/_/g, " ")}: ${Array.isArray(v) ? v.join(", ") : str(v)}`);
  for (const [k, v] of Object.entries(c.fields ?? {}))
    if (!fieldKeys.has(k) && str(v)) out.push(`${k.replace(/_/g, " ")}: ${str(v)}`);
  return out.join("; ");
}

/* ── Common columns ──────────────────────────────────────────── */
export function commonColumns(today = istToday()): CaseColumn[] {
  const lastNote = (c: CaseDoc) => {
    const h = [...(c.history ?? [])].reverse().find((x) => str(x.note));
    return h ? `${istDate(h.at)}${h.by ? ` (${h.by})` : ""}: ${str(h.note)}` : "";
  };
  return [
    { header: "Case ID", width: 11, get: (r) => r.c.caseId },
    { header: "Module", width: 26, get: (r) => MODULES[r.c.module]?.title ?? r.c.module },
    { header: "Case type", width: 28, get: (r) => subcategoryLabel(r.c.module, r.c.subcategory) },
    { header: "Group / segment", width: 24, get: (r) => groupLabel(r.c) },
    { header: "Priority", width: 9, get: (r) => cap(r.c.priority) },
    { header: "Open / closed", width: 9, get: (r) => (r.c.closed ? "Closed" : "Open") },
    { header: "Case status", width: 20, get: (r) => WORKFLOW_LABEL[effectiveWorkflow(r.c)] ?? "" },
    { header: "Stage", width: 22, get: (r) => stageLabel(r.c.module, r.c.stage) },
    {
      header: "Overdue",
      width: 8,
      get: (r) => (!r.c.closed && r.c.dueDate && r.c.dueDate < today ? "Yes" : ""),
    },
    { header: "Community", width: 22, get: (r) => r.community },
    { header: "Household ID", width: 15, get: (r) => r.c.householdId },
    { header: "Beneficiary", width: 22, get: (r) => r.c.subjectName ?? "" },
    { header: "Age", width: 9, get: (r) => r.person.age },
    { header: "Sex", width: 9, get: (r) => r.person.sex },
    { header: "Phone", width: 13, get: (r) => r.person.phone },
    { header: "Community Mobiliser", width: 22, get: (r) => r.cmName },
    { header: "Assigned to (staff)", width: 18, get: (r) => r.c.assignee ?? "" },
    { header: "Opened on", width: 11, get: (r) => istDate(r.c.createdAt) },
    { header: "Last updated", width: 16, get: (r) => istDateTime(r.c.updatedAt) },
    { header: "Follow-up due", width: 12, get: (r) => r.c.dueDate ?? "" },
    { header: "Follow-ups recorded", width: 10, get: (r) => r.c.followupCount ?? 0 },
    {
      header: "Last follow-up date",
      width: 12,
      get: (r) => r.lastFollowup?.followupDate || istDate(r.c.lastFollowupAt),
    },
    { header: "Last follow-up by", width: 20, get: (r) => r.lastFollowup?.cmName ?? "" },
    { header: "Last follow-up: observations", width: 40, get: (r) => r.lastFollowup?.observations ?? "" },
    { header: "Last follow-up: actions taken", width: 40, get: (r) => r.lastFollowup?.actionsTaken ?? "" },
    { header: "Last follow-up: remarks", width: 30, get: (r) => r.lastFollowup?.remarks ?? "" },
    { header: "Closure request", width: 20, get: (r) => (r.closure ? CLOSURE_STATUS[r.closure.status] ?? r.closure.status : "") },
    { header: "Closure requested on", width: 12, get: (r) => istDate(r.closure?.requestedAt) },
    { header: "Closure requested by", width: 20, get: (r) => r.closure?.requestedByName ?? "" },
    { header: "Closure request note", width: 30, get: (r) => r.closure?.note ?? "" },
    {
      header: "Closure decisions",
      width: 40,
      get: (r) =>
        (r.closure?.decisions ?? [])
          .map(
            (d) =>
              `${d.decision === "approve" ? "Approved" : "Rejected"} by ${d.name} (${ROLE[d.role] ?? d.role}) on ${istDate(d.at)}${d.reason ? ` — ${d.reason}` : ""}`
          )
          .join("\n"),
    },
    { header: "Closed on", width: 11, get: (r) => istDate(r.c.closedAt) },
    { header: "How closed", width: 22, get: (r) => (r.c.closedVia ? CLOSED_VIA[r.c.closedVia] ?? r.c.closedVia : "") },
    { header: "Latest case note", width: 40, get: (r) => lastNote(r.c) },
    { header: "Source", width: 16, get: (r) => SOURCE[r.c.source] ?? r.c.source },
    { header: "Other details", width: 30, get: (r) => otherDetails(r.c) },
  ];
}

/* ── Look-ups the rows need, done in a few batched queries ───── */
const norm = (s: unknown) => str(s).toLowerCase().replace(/\s+/g, " ");

/** Find the case's person in the survey roster (by name) for age / sex / phone. */
function findPerson(c: CaseDoc, s: Row | undefined): { person: CaseExportItem["person"]; row?: Row } {
  const metaAge = str((c.meta ?? {}).age);
  const hhPhone = str((s?.data as Row | undefined)?.respondent_phone);
  const out = { person: { age: metaAge, sex: "", phone: hhPhone } };
  if (!s || !c.subjectName) return out;
  const want = norm(c.subjectName);
  type Group = { rows: Row[]; name: string; age: string; sex: string; phone?: string; months?: boolean };
  const members: Group = { rows: (s.members as Row[]) ?? [], name: "member_name", age: "member_age", sex: "member_gender", phone: "member_phone" };
  const legacy: Partial<Record<CaseModule, Group>> = {
    early_childhood: { rows: (s.children_0_3 as Row[]) ?? [], name: "child_0_3_name", age: "child_0_3_age_months", sex: "child_0_3_gender", months: true },
    education: { rows: (s.children_4_12 as Row[]) ?? [], name: "child_name", age: "child_age", sex: "child_gender" },
    youth: { rows: (s.youth_13_24 as Row[]) ?? [], name: "youth_name", age: "youth_age", sex: "youth_gender" },
  };
  const groups = [legacy[c.module], members].filter(Boolean) as Group[];
  for (const g of groups) {
    const hits = g.rows.filter((x) => norm(x[g.name]) === want);
    if (!hits.length) continue;
    const p = (metaAge && hits.find((x) => str(x[g.age]) === metaAge)) || hits[0];
    const age = str(p[g.age]);
    return {
      person: {
        age: metaAge || (age ? (g.months ? `${age} months` : age) : ""),
        sex: optionLabel([g.sex, "member_gender"], p[g.sex]),
        phone: (g.phone && str(p[g.phone])) || hhPhone,
      },
      row: p,
    };
  }
  return out;
}

export async function buildExportItems(
  docs: CaseDoc[],
  communityLabels: Record<string, string>
): Promise<CaseExportItem[]> {
  const ids = docs.map((d) => d._id as ObjectId);
  const cmIds = [
    ...new Map(
      docs
        .map((d) => d.assignedCmId ?? d.mobiliserId)
        .filter((x): x is ObjectId => !!x)
        .map((x) => [String(x), x])
    ).values(),
  ];
  const surveyIds = [...new Map(docs.map((d) => [String(d.surveyId), d.surveyId])).values()].filter(Boolean);

  const [users, followups, closures, surveys] = await Promise.all([
    cmIds.length
      ? (await usersCol()).find({ _id: { $in: cmIds } }, { projection: { name: 1 } }).toArray()
      : [],
    ids.length
      ? (await caseFollowupsCol())
          .aggregate<{ _id: ObjectId; last: CaseFollowupDoc }>([
            { $match: { caseId: { $in: ids }, status: "submitted" } },
            { $sort: { followupDate: -1, submittedAt: -1, _id: -1 } },
            { $group: { _id: "$caseId", last: { $first: "$$ROOT" } } },
          ])
          .toArray()
      : [],
    ids.length
      ? (await caseClosuresCol())
          .aggregate<{ _id: ObjectId; last: CaseClosureDoc }>([
            { $match: { caseId: { $in: ids } } },
            { $sort: { requestedAt: -1, _id: -1 } },
            { $group: { _id: "$caseId", last: { $first: "$$ROOT" } } },
          ])
          .toArray()
      : [],
    surveyIds.length
      ? (await surveysCol())
          .find(
            { _id: { $in: surveyIds } },
            {
              projection: {
                ...Object.fromEntries(EXTRA_SURVEY_KEYS.map((k) => [`data.${k}`, 1])),
                ...Object.fromEntries(
                  EXTRA_PERSON_KEYS.flatMap((k) => ["members", "children_4_12"].map((g) => [`${g}.${k}`, 1]))
                ),
                "data.respondent_phone": 1,
                "members.member_name": 1,
                "members.member_age": 1,
                "members.member_gender": 1,
                "members.member_phone": 1,
                "children_0_3.child_0_3_name": 1,
                "children_0_3.child_0_3_age_months": 1,
                "children_0_3.child_0_3_gender": 1,
                "children_4_12.child_name": 1,
                "children_4_12.child_age": 1,
                "children_4_12.child_gender": 1,
                "youth_13_24.youth_name": 1,
                "youth_13_24.youth_age": 1,
                "youth_13_24.youth_gender": 1,
              },
            }
          )
          .toArray()
      : [],
  ]);

  const nameById = new Map(users.map((u) => [String(u._id), u.name]));
  const fuById = new Map(followups.map((f) => [String(f._id), f.last]));
  const clById = new Map(closures.map((f) => [String(f._id), f.last]));
  const surveyById = new Map(surveys.map((s) => [String(s._id), s as unknown as Row]));

  return docs.map((c) => {
    const survey = surveyById.get(String(c.surveyId));
    const found = findPerson(c, survey);
    return {
      c,
      cmName: nameById.get(String(c.assignedCmId ?? c.mobiliserId ?? "")) ?? "",
      community:
        communityLabels[c.settlementCode] ?? SETTLEMENT_BY_CODE[c.settlementCode]?.label ?? c.settlementCode,
      person: found.person,
      personRow: found.row,
      surveyData: survey?.data as Row | undefined,
      lastFollowup: fuById.get(String(c._id)),
      closure: clById.get(String(c._id)),
    };
  });
}

const CLOSURE_FILTER: Record<string, string> = {
  pending: "Pending verification",
  approved: "Approved closures",
  rejected: "Rejected (revision required)",
};
const FOLLOWUP_FILTER: Record<string, string> = {
  none: "Not yet followed up",
  submitted: "Follow-up recorded",
};

/** Readable summary of the filters in the query string, for the file's "About" sheet. */
export function describeFilters(
  p: URLSearchParams,
  communityLabels: Record<string, string>,
  cmName?: string
): [string, string][] {
  const out: [string, string][] = [];
  const m = p.get("module");
  out.push(["Module", m && m in MODULES ? MODULES[m as CaseModule].title : "All modules"]);
  const st = p.get("status") ?? "";
  out.push(["Status", cap(["open", "closed", "overdue", "all"].includes(st) ? st : "open")]);
  const plain: [string, string][] = [
    ["segment", "Group"],
    ["subcategory", "Case type"],
    ["settlement", "Community"],
    ["priority", "Priority"],
    ["workflow", "Case status"],
    ["closure", "Closure"],
    ["followup", "Follow-up"],
    ["cm", "Community Mobiliser"],
    ["reviewer", "Reviewer (id)"],
    ["from", "Opened from"],
    ["to", "Opened to"],
    ["q", "Search"],
  ];
  for (const [k, label] of plain) {
    const v = p.get(k);
    if (!v) continue;
    let shown = v;
    if (k === "segment") shown = SEGMENT_BY_KEY[v]?.label ?? v;
    else if (k === "subcategory" && m && m in MODULES) shown = subcategoryLabel(m as CaseModule, v);
    else if (k === "settlement") shown = communityLabels[v] ?? SETTLEMENT_BY_CODE[v]?.label ?? v;
    else if (k === "cm") shown = cmName || v;
    else if (k === "closure") shown = CLOSURE_FILTER[v] ?? v;
    else if (k === "followup") shown = FOLLOWUP_FILTER[v] ?? v;
    else if (k === "workflow") shown = v.split(",").map((x) => WORKFLOW_LABEL[x] ?? x).join(", ");
    out.push([label, shown]);
  }
  return out;
}
