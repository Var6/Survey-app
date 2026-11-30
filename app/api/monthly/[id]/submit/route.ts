import { ObjectId } from "mongodb";
import { json, handleError, requireRoles } from "@/lib/api";
import { monthlyReportsCol } from "@/lib/models";
import { publicMonthlyReport } from "@/lib/serialize";
import { variantForAuthorRole } from "@/lib/monthly/variants";
import { deadlineFor, isLate } from "@/lib/monthly/deadline";
import { monthKey, isFileableMonth } from "@/lib/monthly/month";
import { monthOf, computeMonthlyDashboard } from "@/lib/monthly/dashboard";

export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("programme_manager", "cm", "mis");
    const { id } = await ctx.params;
    let _id: ObjectId;
    try {
      _id = new ObjectId(id);
    } catch {
      return json({ error: "Invalid id" }, 400);
    }

    const col = await monthlyReportsCol();
    const doc = await col.findOne({ _id });
    if (!doc) return json({ error: "Report not found" }, 404);
    // The form sends the version it shows; a report corrected or moved to
    // another month by the office meanwhile must not be submitted from a stale tab.
    const sent = (await req.json().catch(() => null)) as { expectedUpdatedAt?: unknown } | null;
    const expected = sent && typeof sent.expectedUpdatedAt === "string" ? sent.expectedUpdatedAt : null;
    if (expected && new Date(expected).getTime() !== new Date(doc.updatedAt).getTime()) {
      return json({ error: "This report was changed meanwhile (perhaps corrected by the office) — reload it." }, 409);
    }

    const author = doc.authorRole || "programme_manager";
    if (author !== user.role) return json({ error: "Forbidden" }, 403);
    // Single-PM programme: any programme_manager may submit the month's report.
    if (user.role !== "programme_manager" && String(doc.programmeManagerId) !== String(user._id)) {
      return json({ error: "Forbidden" }, 403);
    }
    if (doc.status !== "draft" && doc.status !== "returned") {
      return json({ error: "Report already submitted" }, 409);
    }
    // A draft made for a month that has not ended yet waits until it has. A
    // returned report was filed once already, so it may always go back.
    if (doc.status === "draft" && !isFileableMonth(monthKey(doc.monthStart))) {
      return json(
        {
          error:
            "महीना पूरा होने के बाद ही उसकी रिपोर्ट भरी जा सकती है / A month can be reported only after it ends",
        },
        400
      );
    }

    const variant = variantForAuthorRole(doc.authorRole);
    const data = doc.data || {};
    const cert = doc.certification || {};
    const issues: string[] = [];

    for (const rule of variant.required) {
      const v = data[rule.field];
      const empty =
        v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
      if (empty) issues.push(rule.message);
    }
    if (variant.certification.some((c) => !cert[c.key])) {
      issues.push(
        variant.lang === "hi"
          ? "घोषणा वाले सभी बॉक्स टिक करें।"
          : "All certification boxes must be checked."
      );
    }
    if (
      variant.hasSettlementControl &&
      (doc.settlements || []).some((s) => s.status === "red" && (!s.reason || !s.corrective))
    ) {
      issues.push("Every Red settlement needs a reason and corrective action.");
    }

    if (issues.length) {
      return json({ error: "Cannot submit yet", issues }, 400);
    }

    const now = new Date();
    // Late filings are still accepted (never lock people out) but are marked,
    // so the review screens can show them. The deadline is the 4th, India time.
    const month = monthKey(doc.monthStart);
    // Freeze the numbers as they stand at submission, not whenever the draft
    // was last opened — otherwise a draft opened early keeps a few days' data.
    const { monthStart, monthEnd } = monthOf(doc.monthStart);
    const dashboard = await computeMonthlyDashboard(
      monthStart,
      monthEnd,
      doc.authorRole === "cm" ? { mobiliserId: doc.programmeManagerId } : undefined
    );
    const res = await col.updateOne(
      { _id, updatedAt: doc.updatedAt },
      {
        $set: {
          status: "submitted",
          dashboard,
          submittedAt: now,
          updatedAt: now,
          late: isLate(month, now),
          deadlineAt: deadlineFor(month),
        },
      }
    );
    if (!res.matchedCount) {
      return json({ error: "This report was changed meanwhile (perhaps corrected by the office) — reload it." }, 409);
    }
    const updated = await col.findOne({ _id });
    return json({ report: publicMonthlyReport(updated!, { pmName: user.name }) });
  } catch (e) {
    return handleError(e);
  }
}
