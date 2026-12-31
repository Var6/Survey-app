import { json, handleError, requireRoles } from "@/lib/api";
import { deletedSurveysCol, surveysCol, type SurveyDoc } from "@/lib/models";
import { buildBinFilter } from "@/lib/survey-bin";
import { settlementLabels } from "@/lib/settlements";
import { EXPORT_ROW_LIMIT, exportFormat, fileDate, istStamp, tableResponse } from "@/lib/export-table";

export const runtime = "nodejs";

const ROLE_LABEL: Record<string, string> = {
  director: "Director", programme_manager: "Programme Manager", mis: "MIS", cm: "Community Mobiliser", accountant: "Accountant",
};
const BIN_STATE: Record<string, string> = {
  deleted: "In the bin", restoring: "Restore under way / interrupted", restored: "Restored", deleting: "Being deleted",
};
const SURVEY_STATUS: Record<string, string> = { complete: "Complete", partial: "Partial", refused_midway: "Refused midway" };

/** Only the summary fields of the moved survey are read — never the full answers. */
const SURVEY_FIELDS = ["data.head_name", "data.hh_total_members", "mobiliserCode", "status", "sync.status", "sync.frappeId", "submittedAt"];

/**
 * Excel (default) or CSV of the survey bin with the screen's filters
 * (?status=deleted|restored, ?settlement=, ?q=) — every page. The survey
 * summary comes from the copy in the bin, or for a restored entry from the
 * live survey it went back to.
 */
export async function GET(req: Request) {
  try {
    await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildBinFilter(p);
    const col = await deletedSurveysCol();
    const total = await col.countDocuments(filter);
    if (total > EXPORT_ROW_LIMIT) return json({ error: "Too many entries for one file — narrow the filters." }, 413);

    const restoredTab = p.get("status") === "restored";
    const projection: Record<string, 1> = Object.fromEntries(
      [
        "status", "surveyId", "householdId", "settlementCode", "headName", "mobiliserName", "surveyStatus", "surveyCreatedAt",
        "frappeId", "reason", "deletedAt", "deletedBy", "counts", "restoredAt", "restoredBy",
        ...SURVEY_FIELDS.map((f) => `survey.${f}`),
      ].map((k) => [k, 1])
    );
    const docs = await col
      .find(filter, { projection })
      .sort(restoredTab ? { restoredAt: -1, _id: -1 } : { deletedAt: -1, _id: -1 })
      .toArray();

    // Restored entries no longer hold the survey: read its summary from the live copy.
    const liveIds = docs.filter((d) => !d.survey).map((d) => d.surveyId);
    const live = liveIds.length
      ? await (await surveysCol())
          .find({ _id: { $in: liveIds } }, { projection: Object.fromEntries(SURVEY_FIELDS.map((f) => [f, 1])) })
          .toArray()
      : [];
    const liveById = new Map(live.map((s) => [String(s._id), s as Partial<SurveyDoc>]));
    const labels = await settlementLabels();

    const head = [
      "Household ID", "Community", "Community code", "Household head", "Members", "Mobiliser", "Mobiliser code",
      "Survey date", "Survey submitted", "Survey status", "Frappe sync", "Frappe ID",
      "Deleted by", "Deleted by (role)", "Deleted on", "Reason",
      "Restore state", "Restored by", "Restored on",
      "Cases moved", "Open cases", "Follow-ups", "Closure records", "Pending closures", "Support records linked",
      "Survey summary from",
    ];
    const rows = docs.map((e) => {
      const s: Partial<SurveyDoc> | undefined = e.survey ?? liveById.get(String(e.surveyId));
      const d = (s?.data ?? {}) as Record<string, unknown>;
      const c = e.counts ?? { cases: 0, openCases: 0, followups: 0, closures: 0, pendingClosures: 0, notifications: 0, supportLinked: 0 };
      return [
        e.householdId, labels[e.settlementCode] || e.settlementCode, e.settlementCode, e.headName || String(d.head_name ?? ""),
        d.hh_total_members == null ? "" : String(d.hh_total_members), e.mobiliserName || "", s?.mobiliserCode || "",
        istStamp(e.surveyCreatedAt).slice(0, 10), istStamp(s?.submittedAt), SURVEY_STATUS[e.surveyStatus] ?? e.surveyStatus,
        s?.sync?.status || "", e.frappeId || s?.sync?.frappeId || "",
        e.deletedBy?.name || "", ROLE_LABEL[e.deletedBy?.role] ?? e.deletedBy?.role ?? "", istStamp(e.deletedAt), e.reason,
        BIN_STATE[e.status] ?? e.status, e.restoredBy?.name || "", istStamp(e.restoredAt),
        c.cases, c.openCases, c.followups, c.closures, c.pendingClosures, c.supportLinked,
        e.survey ? "Copy in the bin" : s ? "Live survey (restored)" : "Not available",
      ];
    });

    return tableResponse({
      head,
      rows,
      widths: [18, 22, 16, 22, 9, 20, 10, 12, 17, 13, 11, 13, 20, 16, 17, 40, 16, 20, 17, 9, 9, 9, 9, 9, 9, 20],
      sheetName: restoredTab ? "Restored surveys" : "Deleted surveys",
      filename: `${restoredTab ? "restored-surveys" : "deleted-surveys"}-${fileDate()}`,
      format: exportFormat(p),
    });
  } catch (e) {
    return handleError(e);
  }
}
