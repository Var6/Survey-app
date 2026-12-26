import { ObjectId, type Collection } from "mongodb";
import {
  monthlyReportsCol,
  usersCol,
  type MonthlyReportDoc,
  type Role,
  type SettlementStatus,
} from "@/lib/models";
import { audit } from "@/lib/audit";
import { notifyUsers } from "@/lib/notifications";
import { isRepeat } from "@/lib/questionnaire/types";
import { canChangeMonth, canOfficeEdit } from "./access";
import { computeMonthlyDashboard, monthFromKey } from "./dashboard";
import { deadlineFor, isLate } from "./deadline";
import { isFileableMonth, isMonthKey, monthKey, monthLabel } from "./month";
import { fileAnswerKeys, monthlyReportId, variantForAuthorRole, type MonthlyVariant } from "./variants";

/* Office corrections to a monthly report: MIS and the Director fixing the
   answers of a report that was handed in, or moving a report to the month of
   work it really covers. Server only (imports the database) — the permission
   rule itself is in ./access.ts so the screens can use it too.

   Every change is written in ONE conditional update (on updatedAt, so two
   people saving at once cannot overwrite each other), adds a history line on
   the report, an audit entry and a notification to the author. Approval is
   never touched: an approved report stays approved.

   No lib/api import here (it pulls in the session cookie), so scripts can load
   this file too; routes turn OfficeChangeError into a JSON response. */

export class OfficeChangeError extends Error {
  status: number;
  issues?: string[];
  constructor(status: number, message: string, issues?: string[]) {
    super(message);
    this.status = status;
    this.issues = issues;
    this.name = "OfficeChangeError";
  }
}

export interface OfficeActor {
  _id?: ObjectId;
  name: string;
  role: Role;
}

const ROLE_LABEL: Record<string, string> = {
  director: "Director",
  mis: "MIS",
  programme_manager: "Programme Manager",
  cm: "Community Mobiliser",
};
const roleLabel = (r: string) => ROLE_LABEL[r] ?? r;

const CONFLICT = "Someone saved this report meanwhile — reload";

const toOid = (id: string): ObjectId | null => {
  try {
    return new ObjectId(id);
  } catch {
    return null;
  }
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Keys (never values — answers can hold names) whose answer differs. */
function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !same(before[k], after[k]))
    .sort();
}

const isEmptyValue = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** The answer names a variant's form has (notes carry no answer). */
function variantFieldNames(variant: MonthlyVariant): Set<string> {
  const names = new Set<string>();
  for (const section of variant.sections) {
    for (const item of section.items) {
      if (isRepeat(item)) names.add(item.name);
      else if (item.type !== "note") names.add(item.name);
    }
  }
  // Uploaded photos / PDFs of a question (validated by the route before this runs).
  for (const k of fileAnswerKeys(variant).keys()) names.add(k);
  return names;
}

function sameInstant(a: Date | string | undefined | null, b: Date | string | undefined | null) {
  if (!a || !b) return false;
  return new Date(a).getTime() === new Date(b).getTime();
}

/**
 * The report id a new or moved report gets — the same rule creation has always
 * used: the variant prefix and month, plus the mobiliser code for a CM. If that
 * id already belongs to someone else (two mobilisers have shared a code before
 * now), the author gets their own distinct id with their user-id tail.
 * `ignore` lists documents that are about to disappear or are the report being
 * moved. Throws 409 when even the fallback id is taken.
 */
export async function reportIdFor(
  col: Collection<MonthlyReportDoc>,
  variant: MonthlyVariant,
  author: { _id: ObjectId; mobiliserCode?: string },
  year: number,
  month: number,
  ignore: ObjectId[] = []
): Promise<string> {
  const skip = new Set(ignore.map(String));
  const idTail = String(author._id).slice(-4);
  const suffix = variant.key === "cm" ? author.mobiliserCode || idTail : undefined;
  const holder = async (reportId: string) => {
    const h = await col.findOne({ reportId }, { projection: { programmeManagerId: 1 } });
    return h && !skip.has(String(h._id)) ? h : null;
  };

  const base = monthlyReportId(variant, year, month, suffix);
  const baseHolder = await holder(base);
  if (!baseHolder) return base;
  if (String(baseHolder.programmeManagerId) === String(author._id)) {
    throw new OfficeChangeError(409, `${base} already exists for this author — open that report instead`);
  }
  // Somebody else owns that id — fall back to one that is unique to this user.
  const fallback = monthlyReportId(variant, year, month, `${suffix ?? ""}${suffix ? "-" : ""}${idTail}`);
  if (!(await holder(fallback))) return fallback;
  throw new OfficeChangeError(409, `Both ${base} and ${fallback} are already taken — ask the Director to sort out the duplicate first`);
}

/** A draft nobody has started: never submitted, no answers, no box ticked, settlements as created. */
function isEmptyDraft(d: MonthlyReportDoc): boolean {
  if (d.status !== "draft" || d.submittedAt) return false;
  if (Object.values(d.data || {}).some((v) => !isEmptyValue(v))) return false;
  if (Object.values(d.certification || {}).some(Boolean)) return false;
  return (d.settlements || []).every((s) => s.status === "green" && !s.reason && !s.corrective);
}

async function notifyAuthor(
  doc: MonthlyReportDoc,
  actor: OfficeActor,
  title: string,
  body: string,
  dedupeKey: string
) {
  await notifyUsers(
    [doc.programmeManagerId],
    { category: "monthly_edited", title, body, relatedType: "monthly", relatedId: String(doc._id), dedupeKey },
    { excludeUserId: actor._id }
  );
}

/* ─── Office edit of the answers ────────────────────────────── */

export interface OfficeEditInput {
  /** updatedAt of the version the editor opened — a newer one means someone else saved. */
  expectedUpdatedAt?: string;
  data?: Record<string, unknown>;
  settlements?: SettlementStatus[];
}

/**
 * MIS / Director correct the answers of a submitted or approved report. Only
 * the variant's own answer names are taken from `data`; the author's
 * certification and the frozen dashboard numbers are never changed. Status,
 * submission date, deadline and lateness stay as they were. Returns the saved
 * document.
 */
export async function officeEditReport(
  actor: OfficeActor,
  doc: MonthlyReportDoc,
  input: OfficeEditInput
): Promise<MonthlyReportDoc> {
  const isOwner = !!actor._id && String(actor._id) === String(doc.programmeManagerId);
  if (!canOfficeEdit(actor.role, doc.authorRole, isOwner, doc.status)) {
    if (doc.status === "draft" || doc.status === "returned") {
      throw new OfficeChangeError(403, "This report is with its author (draft or returned) — only they can change it now");
    }
    throw new OfficeChangeError(403, "Forbidden");
  }
  if (typeof input.expectedUpdatedAt !== "string" || !input.expectedUpdatedAt) {
    throw new OfficeChangeError(400, "expectedUpdatedAt is required — reload the report and try again");
  }
  if (!sameInstant(input.expectedUpdatedAt, doc.updatedAt)) throw new OfficeChangeError(409, CONFLICT);

  const variant = variantForAuthorRole(doc.authorRole);
  const allowed = variantFieldNames(variant);
  const before = doc.data || {};
  const merged: Record<string, unknown> = { ...before };
  if (input.data && typeof input.data === "object" && !Array.isArray(input.data)) {
    for (const [k, v] of Object.entries(input.data)) {
      if (allowed.has(k)) merged[k] = v;
    }
  }
  const fields = changedKeys(before, merged);

  let settlements: SettlementStatus[] | undefined;
  if (variant.hasSettlementControl && Array.isArray(input.settlements)) {
    if (!same(input.settlements, doc.settlements || [])) {
      settlements = input.settlements;
      fields.push("settlements");
    }
  }
  if (!fields.length) throw new OfficeChangeError(400, "Nothing changed");

  // A correction may not blank an answer the report needs (same rules as
  // submitting). Answers it does not touch are left as the author filed them.
  const issues: string[] = [];
  for (const rule of variant.required) {
    if (fields.includes(rule.field) && isEmptyValue(merged[rule.field])) issues.push(rule.message);
  }
  if (settlements?.some((s) => s.status === "red" && (!s.reason || !s.corrective))) {
    issues.push("Every Red settlement needs a reason and corrective action.");
  }
  if (issues.length) throw new OfficeChangeError(400, "Some required answers are empty", issues);

  const now = new Date();
  const n = fields.length;
  const note = `Edited ${n} answer${n === 1 ? "" : "s"}`;
  const col = await monthlyReportsCol();
  const res = await col.updateOne(
    { _id: doc._id, updatedAt: doc.updatedAt },
    {
      $set: {
        data: merged,
        ...(settlements ? { settlements } : {}),
        updatedAt: now,
        lastEditedAt: now,
        lastEditedBy: { id: actor._id, name: actor.name, role: actor.role },
      },
      $inc: { editCount: 1 },
      $push: {
        history: { at: now, byId: actor._id, by: actor.name, role: actor.role, action: "edited", note, fields },
      },
    }
  );
  if (res.matchedCount === 0) throw new OfficeChangeError(409, CONFLICT);

  const month = monthKey(doc.monthStart);
  const count = (doc.editCount ?? 0) + 1;
  await audit({
    actor,
    action: "monthly.edited",
    entityType: "monthly_report",
    entityId: String(doc._id),
    ref: doc.reportId,
    summary: `${note} in ${doc.reportId} (${monthLabel(month)})`,
    meta: { fields, status: doc.status, authorRole: doc.authorRole ?? "programme_manager" },
  });
  await notifyAuthor(
    doc,
    actor,
    `Your ${monthLabel(month)} monthly report was corrected`,
    `${actor.name} (${roleLabel(actor.role)}) changed ${n} answer${n === 1 ? "" : "s"} in ${doc.reportId}. Its status is still ${doc.status}.`,
    `monthly_edited:${doc._id}:${count}`
  );

  return (await col.findOne({ _id: doc._id }))!;
}

/* ─── Month change ──────────────────────────────────────────── */

export interface MonthChangeResult {
  from: { reportId: string; month: string };
  to: { reportId: string; month: string };
  /** reportId of an empty draft in the target month that was (or would be) removed. */
  removedEmptyDraft?: string;
  /** Recomputed lateness; null when the report predates the deadline rule (none stored). */
  late?: boolean | null;
}

/**
 * Move a report to the month of work it really covers. Used by
 * POST /api/monthly/:id/month and by one-off correction scripts.
 *
 * Everything is checked before anything is written. The report gets the id
 * it would have been created with for that month, its month bounds, and a
 * fresh dashboard for the new month (a CM's own work only). Deadline and
 * lateness are recomputed only when the report already had a deadline stored
 * — reports filed before the deadline rule are not newly marked late. Status,
 * answers, certification, review and submission date stay. The old id stays
 * in the report's history.
 *
 * Refused when the same author already has a report in that month with any
 * answer or that is not a draft; an EMPTY draft there is removed (after every
 * check passes) and noted in the history. `dryRun` validates and computes
 * everything and writes nothing.
 */
export async function changeReportMonth(
  actor: OfficeActor,
  reportObjectId: string,
  month: string,
  reason: string,
  opts: { expectedUpdatedAt?: string; dryRun?: boolean } = {}
): Promise<MonthChangeResult> {
  const _id = toOid(reportObjectId);
  if (!_id) throw new OfficeChangeError(400, "Invalid id");
  if (!isMonthKey(month)) throw new OfficeChangeError(400, "Pick a month (YYYY-MM)");
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 5) throw new OfficeChangeError(400, "Say why the month is being changed (at least 5 characters)");
  if (!isFileableMonth(month)) {
    throw new OfficeChangeError(400, `${monthLabel(month)} has not ended yet — a report can only be for a finished month`);
  }

  const col = await monthlyReportsCol();
  const doc = await col.findOne({ _id });
  if (!doc) throw new OfficeChangeError(404, "Report not found");

  const isOwner = !!actor._id && String(actor._id) === String(doc.programmeManagerId);
  if (!canChangeMonth(actor.role, doc.authorRole, isOwner)) throw new OfficeChangeError(403, "Forbidden");
  if (opts.expectedUpdatedAt !== undefined && !sameInstant(opts.expectedUpdatedAt, doc.updatedAt)) {
    throw new OfficeChangeError(409, CONFLICT);
  }

  const fromMonth = monthKey(doc.monthStart);
  if (fromMonth === month) throw new OfficeChangeError(400, `This report is already for ${monthLabel(month)}`);
  const { monthStart, monthEnd, year, month: mo } = monthFromKey(month);

  // Reports already in the target month: the same author's — or, for a
  // Programme Manager report, ANY PM report (the programme has one PM report
  // a month and PMM ids carry no author suffix, so two would collide in name).
  const variantKey = variantForAuthorRole(doc.authorRole).key;
  const there = await col
    .find(
      (variantKey === "pm"
        ? { monthStart, authorRole: { $in: ["programme_manager", null] } } // null also matches legacy docs with no authorRole
        : { programmeManagerId: doc.programmeManagerId, monthStart }) as never
    )
    .toArray();
  const blocking = there.filter((d) => String(d._id) !== String(_id) && !isEmptyDraft(d));
  if (blocking.length) {
    const b = blocking[0];
    throw new OfficeChangeError(
      409,
      `${monthLabel(month)} already has ${b.reportId} (${b.status})${variantKey === "pm" ? "" : " by the same author"}. Move that report to its right month, or resolve it, first.`
    );
  }
  const drafts = there.filter((d) => String(d._id) !== String(_id) && isEmptyDraft(d));

  // New id, built exactly as creation builds it.
  const variant = variantForAuthorRole(doc.authorRole);
  const authorUser = await (await usersCol()).findOne(
    { _id: doc.programmeManagerId },
    { projection: { mobiliserCode: 1, name: 1 } }
  );
  let code = authorUser?.mobiliserCode;
  if (!authorUser && variant.key === "cm") {
    // Author account gone: keep the code the old id carries.
    const tail = String(doc.programmeManagerId).slice(-4);
    code = doc.reportId.replace(/^[A-Z]+-\d{4}-\d{2}-?/, "").replace(new RegExp(`-?${tail}$`), "") || undefined;
  }
  const toReportId = await reportIdFor(
    col,
    variant,
    { _id: doc.programmeManagerId, mobiliserCode: code },
    year,
    mo,
    [_id, ...drafts.map((d) => d._id!)]
  );

  // Deadline and lateness only for reports filed under the deadline rule.
  const hadDeadline = !!doc.deadlineAt;
  const deadlineAt = hadDeadline ? deadlineFor(month) : undefined;
  const late = hadDeadline ? (doc.submittedAt ? isLate(month, doc.submittedAt) : doc.late ?? false) : null;

  const removedEmptyDraft = drafts.length ? drafts.map((d) => d.reportId).join(", ") : undefined;
  const result: MonthChangeResult = {
    from: { reportId: doc.reportId, month: fromMonth },
    to: { reportId: toReportId, month },
    ...(removedEmptyDraft ? { removedEmptyDraft } : {}),
    late,
  };

  // A mobiliser's report counts only their own work (see POST /api/monthly).
  const dashboard = await computeMonthlyDashboard(
    monthStart,
    monthEnd,
    doc.authorRole === "cm" ? { mobiliserId: doc.programmeManagerId } : undefined
  );
  if (opts.dryRun) return result;

  // All checks passed. Make sure nobody saved the report since it was read
  // before clearing the empty draft out of the way.
  const still = await col.countDocuments({ _id, updatedAt: doc.updatedAt });
  if (!still) throw new OfficeChangeError(409, CONFLICT);
  for (const d of drafts) {
    const del = await col.deleteOne({ _id: d._id, status: "draft", updatedAt: d.updatedAt });
    if (!del.deletedCount) {
      throw new OfficeChangeError(409, `${d.reportId} changed meanwhile — reload and try again`);
    }
  }

  const now = new Date();
  const fromLabel = monthLabel(fromMonth);
  const toLabel = monthLabel(month);
  const note =
    `Month changed from ${fromLabel} to ${toLabel} (${doc.reportId} → ${toReportId}). Reason: ${why}` +
    (removedEmptyDraft ? `. Removed the empty draft ${removedEmptyDraft}.` : "");
  // If the report itself then cannot be written, put the removed drafts back
  // so a failed change never loses anything.
  const restoreDrafts = async () => {
    for (const d of drafts) await col.insertOne(d).catch(() => {});
  };
  try {
    const res = await col.updateOne(
      { _id, updatedAt: doc.updatedAt },
      {
        $set: {
          reportId: toReportId,
          monthStart,
          monthEnd,
          dashboard,
          ...(hadDeadline ? { deadlineAt, late: late ?? false } : {}),
          updatedAt: now,
          lastEditedAt: now,
          lastEditedBy: { id: actor._id, name: actor.name, role: actor.role },
        },
        $inc: { editCount: 1 },
        $push: {
          history: {
            at: now,
            byId: actor._id,
            by: actor.name,
            role: actor.role,
            action: "month_changed",
            note,
            fromReportId: doc.reportId,
            toReportId,
            fromMonth,
            toMonth: month,
            reason: why,
            ...(removedEmptyDraft ? { removedDraft: removedEmptyDraft } : {}),
          },
        },
      }
    );
    if (res.matchedCount === 0) {
      await restoreDrafts();
      throw new OfficeChangeError(409, CONFLICT);
    }
  } catch (e) {
    if (e instanceof OfficeChangeError) throw e;
    await restoreDrafts();
    if ((e as { code?: number }).code === 11000) {
      throw new OfficeChangeError(409, `${toReportId} was taken meanwhile — reload and try again`);
    }
    throw e;
  }

  const count = (doc.editCount ?? 0) + 1;
  // The free-text reason stays on the report; the audit line carries ids and months only.
  await audit({
    actor,
    action: "monthly.month_changed",
    entityType: "monthly_report",
    entityId: String(_id),
    ref: toReportId,
    summary: `${doc.reportId} → ${toReportId} (${fromLabel} → ${toLabel})`,
    meta: {
      fromMonth,
      toMonth: month,
      fromReportId: doc.reportId,
      toReportId,
      status: doc.status,
      authorRole: doc.authorRole ?? "programme_manager",
      ...(removedEmptyDraft ? { removedDraft: removedEmptyDraft } : {}),
      ...(hadDeadline ? { late } : {}),
    },
  });
  await notifyAuthor(
    doc,
    actor,
    `Your monthly report is now for ${toLabel}`,
    `${actor.name} (${roleLabel(actor.role)}) moved ${doc.reportId} from ${fromLabel} to ${toLabel}, the month of the work it covers. It is now ${toReportId}; its status is still ${doc.status}.`,
    `monthly_month_changed:${_id}:${count}`
  );

  return result;
}
