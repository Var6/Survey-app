import { ObjectId } from "mongodb";
import { json, handleError, requireRoles, readJson } from "@/lib/api";
import {
  monthlyReportsCol,
  usersCol,
  type SettlementStatus,
  type UserDoc,
  type MonthlyReportDoc,
} from "@/lib/models";
import { publicMonthlyReport } from "@/lib/serialize";
import { monthOf, computeMonthlyDashboard } from "@/lib/monthly/dashboard";
import { canOfficeEdit } from "@/lib/monthly/access";
import { officeEditReport, OfficeChangeError } from "@/lib/monthly/office-change";
import { fileAnswerKeys, variantForAuthorRole } from "@/lib/monthly/variants";
import { parseFiles } from "@/lib/report-files";

export const runtime = "nodejs";

function oid(id: string): ObjectId | null {
  try {
    return new ObjectId(id);
  } catch {
    return null;
  }
}

/**
 * Answers that hold uploaded files must be files this app stored under
 * "reports/" (parseFiles: same rule as the other report forms). Returns the
 * answers with those lists cleaned; throws 400 on a bad entry.
 */
function cleanFileAnswers(doc: MonthlyReportDoc, data: Record<string, unknown>): Record<string, unknown> {
  const out = { ...data };
  for (const k of fileAnswerKeys(variantForAuthorRole(doc.authorRole)).keys()) {
    if (k in out) out[k] = parseFiles(out[k], "Photos");
  }
  return out;
}

const isOwner = (user: UserDoc, doc: MonthlyReportDoc) =>
  String(doc.programmeManagerId) === String(user._id);

/**
 * The Director reads everything. A Programme Manager reads the CM and MIS
 * reports they review, plus the month's PM report (single-PM programme).
 * Community Mobilisers and the MIS Supervisor read only their own.
 */
function canRead(user: UserDoc, doc: MonthlyReportDoc): boolean {
  // Director, Programme Manager and MIS read every report; a mobiliser only
  // their own. Keep in step with lib/monthly/query.ts and lib/monthly/load.ts.
  if (user.role === "director" || user.role === "programme_manager" || user.role === "mis") {
    return true;
  }
  return isOwner(user, doc);
}

/** Only the author's own role may edit — a reviewer never edits the content. */
function canEdit(user: UserDoc, doc: MonthlyReportDoc): boolean {
  const author = doc.authorRole || "programme_manager";
  if (author !== user.role) return false;
  // Single-PM programme: any programme_manager may edit the month's PM report.
  if (user.role === "programme_manager") return true;
  return isOwner(user, doc);
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("programme_manager", "director", "mis", "cm");
    const { id } = await ctx.params;
    const _id = oid(id);
    if (!_id) return json({ error: "Invalid id" }, 400);

    const col = await monthlyReportsCol();
    const doc = await col.findOne({ _id });
    if (!doc) return json({ error: "Report not found" }, 404);
    if (!canRead(user, doc)) return json({ error: "Forbidden" }, 403);

    const users = await usersCol();
    const pm = await users.findOne({ _id: doc.programmeManagerId });
    return json({ report: publicMonthlyReport(doc, { pmName: pm?.name }) });
  } catch (e) {
    return handleError(e);
  }
}

/** Director-only: delete a monthly report (e.g. duplicates / test data). */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireRoles("director");
    const { id } = await ctx.params;
    const _id = oid(id);
    if (!_id) return json({ error: "Invalid id" }, 400);
    const col = await monthlyReportsCol();
    const res = await col.deleteOne({ _id });
    if (!res.deletedCount) return json({ error: "Report not found" }, 404);
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * Save a report. The author saves their own draft or returned report as
 * before. MIS and the Director may also correct someone else's submitted or
 * approved report (the office branch, rule in lib/monthly/access.ts): only
 * the answers change, it needs the updatedAt the editor opened, and it leaves
 * a history line, an audit entry and a notification to the author.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("programme_manager", "cm", "mis", "director");
    const { id } = await ctx.params;
    const _id = oid(id);
    if (!_id) return json({ error: "Invalid id" }, 400);

    const col = await monthlyReportsCol();
    const doc = await col.findOne({ _id });
    if (!doc) return json({ error: "Report not found" }, 404);

    if (!canEdit(user, doc)) {
      const officeRole = user.role === "mis" || user.role === "director";
      // Who may correct is checked here; the status (submitted/approved) is
      // checked in officeEditReport, which explains a draft/returned refusal.
      if (!officeRole || !canOfficeEdit(user.role, doc.authorRole, isOwner(user, doc), "submitted")) {
        return json({ error: "Forbidden" }, 403);
      }
      // Office correction. The author's certification and the frozen
      // dashboard numbers are theirs, so `certification` and `refresh` are ignored.
      const body = await readJson<{
        expectedUpdatedAt?: string;
        data?: Record<string, unknown>;
        settlements?: SettlementStatus[];
      }>(req);
      if (!body || typeof body !== "object") return json({ error: "Invalid request" }, 400);
      if (body.data && typeof body.data === "object" && !Array.isArray(body.data)) {
        body.data = cleanFileAnswers(doc, body.data);
      }
      try {
        const updated = await officeEditReport(user, doc, body);
        const author = await (await usersCol()).findOne(
          { _id: doc.programmeManagerId },
          { projection: { name: 1 } }
        );
        return json({ report: publicMonthlyReport(updated, { pmName: author?.name }) });
      } catch (e) {
        if (e instanceof OfficeChangeError) {
          return json({ error: e.message, ...(e.issues ? { issues: e.issues } : {}) }, e.status);
        }
        throw e;
      }
    }
    if (doc.status !== "draft" && doc.status !== "returned") {
      return json({ error: "This report is locked (already submitted)." }, 409);
    }

    const body = await readJson<{
      data?: Record<string, unknown>;
      settlements?: SettlementStatus[];
      certification?: Record<string, boolean | string>;
      refresh?: boolean;
      /** When the form sends it: refuse to save over a newer version (an office correction or month change). */
      expectedUpdatedAt?: string;
    }>(req);
    if (!body || typeof body !== "object") return json({ error: "Invalid request" }, 400);
    if (body.expectedUpdatedAt && new Date(body.expectedUpdatedAt).getTime() !== new Date(doc.updatedAt).getTime()) {
      return json({ error: "This report was changed meanwhile (perhaps corrected by the office) — reload it." }, 409);
    }

    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (body.data && typeof body.data === "object" && !Array.isArray(body.data)) set.data = cleanFileAnswers(doc, body.data);
    if (Array.isArray(body.settlements)) set.settlements = body.settlements;
    if (body.certification && typeof body.certification === "object")
      set.certification = body.certification;

    if (body.refresh) {
      const { monthStart, monthEnd } = monthOf(doc.monthStart);
      // A mobiliser's report counts only their own work (see POST /api/monthly).
      set.dashboard = await computeMonthlyDashboard(
        monthStart,
        monthEnd,
        doc.authorRole === "cm" ? { mobiliserId: doc.programmeManagerId } : undefined
      );
    }

    const res = await col.updateOne({ _id, updatedAt: doc.updatedAt }, { $set: set });
    if (!res.matchedCount) {
      return json({ error: "This report was changed meanwhile (perhaps corrected by the office) — reload it." }, 409);
    }
    const updated = await col.findOne({ _id });
    return json({ report: publicMonthlyReport(updated!, { pmName: user.name }) });
  } catch (e) {
    return handleError(e);
  }
}
