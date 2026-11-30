import { ObjectId } from "mongodb";
import { json, handleError, requireRoles, readJson } from "@/lib/api";
import { monthlyReportsCol, usersCol } from "@/lib/models";
import { publicMonthlyReport } from "@/lib/serialize";
import { changeReportMonth, OfficeChangeError } from "@/lib/monthly/office-change";

export const runtime = "nodejs";

/**
 * Move a report to the month of work it really covers (MIS and Director;
 * rule in lib/monthly/access.ts, all checks in lib/monthly/office-change.ts).
 * Any status; approval is kept. The report keeps its page (links use the
 * document id); its report id follows the new month and the old one stays in
 * its history.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("mis", "director");
    const { id } = await ctx.params;
    const body = await readJson<{ month?: string; reason?: string; expectedUpdatedAt?: string }>(req);
    if (!body || typeof body !== "object") return json({ error: "Invalid request" }, 400);
    if (typeof body.expectedUpdatedAt !== "string" || !body.expectedUpdatedAt) {
      return json({ error: "expectedUpdatedAt is required — reload the report and try again" }, 400);
    }

    try {
      const res = await changeReportMonth(user, id, String(body.month ?? ""), String(body.reason ?? ""), {
        expectedUpdatedAt: body.expectedUpdatedAt,
      });
      const doc = await (await monthlyReportsCol()).findOne({ _id: new ObjectId(id) });
      if (!doc) return json({ error: "Report not found" }, 404);
      const author = await (await usersCol()).findOne(
        { _id: doc.programmeManagerId },
        { projection: { name: 1 } }
      );
      return json({
        report: publicMonthlyReport(doc, { pmName: author?.name }),
        previousReportId: res.from.reportId,
      });
    } catch (e) {
      if (e instanceof OfficeChangeError) return json({ error: e.message }, e.status);
      throw e;
    }
  } catch (e) {
    return handleError(e);
  }
}
