import { ObjectId } from "mongodb";
import { json, handleError, requireRoles, readJson } from "@/lib/api";
import { monthlyReportsCol, usersCol, ensureIndexes, type MonthlyReportDoc } from "@/lib/models";
import { publicMonthlyReport } from "@/lib/serialize";
import { monthFromKey, computeMonthlyDashboard } from "@/lib/monthly/dashboard";
import { variantForRole, monthlyReportId } from "@/lib/monthly/variants";
import { buildMonthlyFilter } from "@/lib/monthly/query";
import { isFileableMonth, isMonthKey } from "@/lib/monthly/month";
import { SETTLEMENTS } from "@/lib/questionnaire/settlements";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const user = await requireRoles("programme_manager", "director", "mis", "cm");
    const params = new URL(req.url).searchParams;

    // Same rule the Excel export and the PDF print view use.
    const filter = buildMonthlyFilter(user, params);

    const col = await monthlyReportsCol();
    const docs = await col.find(filter).sort({ monthStart: -1 }).toArray();

    const ids = [...new Set(docs.map((d) => String(d.programmeManagerId)))];
    const users = await usersCol();
    const uDocs = ids.length
      ? await users.find({ _id: { $in: ids.map((i) => new ObjectId(i)) } }).toArray()
      : [];
    const nameById = new Map(uDocs.map((u) => [String(u._id), u.name]));

    return json({
      reports: docs.map((d) =>
        publicMonthlyReport(d, { pmName: nameById.get(String(d.programmeManagerId)) })
      ),
    });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * Open (or create) a finished month's report for whoever is calling —
 * Programme Manager, Community Mobiliser or MIS Supervisor. Each author gets
 * their own document for the month.
 */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("programme_manager", "cm", "mis");
    const variant = variantForRole(user.role);
    if (!variant) return json({ error: "No monthly report for this role" }, 403);
    await ensureIndexes();

    // A monthly report covers a finished month, so the default is the month
    // that just ended; the author can pick another month explicitly.
    const body = await readJson<{ month?: string }>(req).catch(() => ({ month: undefined }));
    const { monthStart, monthEnd, year, month } = monthFromKey(body?.month);
    const col = await monthlyReportsCol();
    // A mobiliser's report counts their own work; PM and MIS see the programme.
    const scope = variant.key === "cm" ? { mobiliserId: user._id! } : undefined;

    // CM reports are per-mobiliser, so their id carries the mobiliser code.
    // Two mobilisers have shared a code before now, which would hand one of
    // them the other's report, so the author is always confirmed: if the id is
    // already taken by someone else, this author gets their own distinct id.
    const idTail = String(user._id).slice(-4);
    const suffix = variant.key === "cm" ? user.mobiliserCode || idTail : undefined;
    let reportId = monthlyReportId(variant, year, month, suffix);

    let existing = await col.findOne({ reportId });
    if (existing && String(existing.programmeManagerId) !== String(user._id)) {
      // Somebody else owns that id — fall back to one that is unique to this user.
      reportId = monthlyReportId(variant, year, month, `${suffix ?? ""}${suffix ? "-" : ""}${idTail}`);
      existing = await col.findOne({ reportId });
    }

    // Never start or continue a draft for the current or a future month: a
    // report filed before its month ends would freeze a few days of work under
    // that month's name. A report already filed (or returned) for such a month
    // before this rule still opens, so nobody is locked out of their own work.
    // (A malformed month still falls back to the default month, as before.)
    const tooEarly = isMonthKey(body?.month) && !isFileableMonth(body.month);
    if (tooEarly && (!existing || existing.status === "draft")) {
      return json(
        {
          error:
            "महीना पूरा होने के बाद ही उसकी रिपोर्ट भरी जा सकती है / A month can be reported only after it ends",
        },
        400
      );
    }

    if (existing) {
      if (existing.status === "draft" || existing.status === "returned") {
        const dashboard = await computeMonthlyDashboard(monthStart, monthEnd, scope);
        await col.updateOne(
          { _id: existing._id },
          { $set: { dashboard, updatedAt: new Date() } }
        );
        existing.dashboard = dashboard;
      }
      return json({ report: publicMonthlyReport(existing, { pmName: user.name }) });
    }

    const dashboard = await computeMonthlyDashboard(monthStart, monthEnd, scope);
    const now = new Date();
    const doc: MonthlyReportDoc = {
      reportId,
      programmeManagerId: user._id!,
      authorRole: user.role,
      pmName: user.name,
      monthStart,
      monthEnd,
      status: "draft",
      dashboard,
      settlements: variant.hasSettlementControl
        ? SETTLEMENTS.map((s) => ({ code: s.code, status: "green" as const }))
        : [],
      data: {},
      certification: {},
      createdAt: now,
      updatedAt: now,
    };
    const res = await col.insertOne(doc);
    return json(
      { report: publicMonthlyReport({ ...doc, _id: res.insertedId }, { pmName: user.name }) },
      201
    );
  } catch (e) {
    return handleError(e);
  }
}
