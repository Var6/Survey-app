import { ObjectId } from "mongodb";
import { json, handleError, requireRoles, readJson } from "@/lib/api";
import { monthlyReportsCol, usersCol, ensureIndexes, type MonthlyReportDoc } from "@/lib/models";
import { publicMonthlyReport } from "@/lib/serialize";
import { monthFromKey, monthOf, computeMonthlyDashboard } from "@/lib/monthly/dashboard";
import { variantForRole } from "@/lib/monthly/variants";
import { reportIdFor, OfficeChangeError } from "@/lib/monthly/office-change";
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
 *
 * `{ id }` opens that exact report (it must be the caller's own) — the way
 * "Continue" reaches a report saved under an older id. `{ month }` looks up
 * the caller's own reports for that month first, by author and month (never
 * by working the id out again): a filed one (submitted/approved) is returned
 * so the form shows "already submitted"; otherwise a draft or returned one is
 * opened; a new draft is created only when there is none.
 */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("programme_manager", "cm", "mis");
    const variant = variantForRole(user.role);
    if (!variant) return json({ error: "No monthly report for this role" }, 403);
    await ensureIndexes();

    const body = await readJson<{ month?: string; id?: string }>(req).catch(
      () => ({}) as { month?: string; id?: string }
    );
    const col = await monthlyReportsCol();
    // A mobiliser's report counts their own work; PM and MIS see the programme.
    const scope = variant.key === "cm" ? { mobiliserId: user._id! } : undefined;
    const mine = (d: MonthlyReportDoc) => String(d.programmeManagerId) === String(user._id);
    const ofMyRole = (d: MonthlyReportDoc) => (d.authorRole ?? "programme_manager") === user.role;

    /** Open an existing report: refresh the numbers while it is still being written. */
    const open = async (existing: MonthlyReportDoc) => {
      if (existing.status === "draft" || existing.status === "returned") {
        const { monthStart, monthEnd } = monthOf(existing.monthStart);
        const dashboard = await computeMonthlyDashboard(monthStart, monthEnd, scope);
        await col.updateOne(
          { _id: existing._id },
          { $set: { dashboard, updatedAt: new Date() } }
        );
        existing = (await col.findOne({ _id: existing._id })) ?? { ...existing, dashboard };
      }
      return json({ report: publicMonthlyReport(existing, { pmName: user.name }) });
    };

    if (typeof body?.id === "string" && body.id) {
      let _id: ObjectId;
      try {
        _id = new ObjectId(body.id);
      } catch {
        return json({ error: "Invalid id" }, 400);
      }
      const doc = await col.findOne({ _id });
      if (!doc) return json({ error: "Report not found" }, 404);
      if (!mine(doc) || !ofMyRole(doc)) return json({ error: "Forbidden" }, 403);
      return open(doc);
    }

    // A monthly report covers a finished month, so the default is the month
    // that just ended; the author can pick another month explicitly.
    const { monthStart, monthEnd, year, month } = monthFromKey(body?.month);

    // This author's own reports for the month — however their id was built.
    const sameMonth = (
      await col.find({ programmeManagerId: user._id, monthStart }).sort({ updatedAt: -1 }).toArray()
    ).filter(ofMyRole);
    const isFiled = (d: MonthlyReportDoc) => d.status === "submitted" || d.status === "approved";
    const existing =
      sameMonth.find(isFiled) ??
      sameMonth.find((d) => d.status === "returned") ??
      sameMonth.find((d) => d.status === "draft") ??
      null;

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

    if (existing) return open(existing);

    // CM reports are per-mobiliser, so their id carries the mobiliser code.
    // Two mobilisers have shared a code before now, which would hand one of
    // them the other's report, so the author is always confirmed: if the id is
    // already taken by someone else, this author gets their own distinct id.
    let reportId: string;
    try {
      reportId = await reportIdFor(col, variant, { _id: user._id!, mobiliserCode: user.mobiliserCode }, year, month);
    } catch (e) {
      if (e instanceof OfficeChangeError) return json({ error: e.message }, e.status);
      throw e;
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
    let insertedId: ObjectId;
    try {
      insertedId = (await col.insertOne(doc)).insertedId;
    } catch (e) {
      // Two taps at once: the other request created it — open that one.
      if ((e as { code?: number }).code === 11000) {
        const other = await col.findOne({ reportId });
        if (other && mine(other)) return open(other);
        return json({ error: `${reportId} already exists — reload and try again` }, 409);
      }
      throw e;
    }
    return json(
      { report: publicMonthlyReport({ ...doc, _id: insertedId }, { pmName: user.name }) },
      201
    );
  } catch (e) {
    return handleError(e);
  }
}
