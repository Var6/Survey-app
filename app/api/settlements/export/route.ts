import { handleError, requireRoles } from "@/lib/api";
import { surveysCol, usersCol } from "@/lib/models";
import { listSettlements } from "@/lib/settlements";
import { exportFormat, fileDate, istStamp, tableResponse, yesNo } from "@/lib/export-table";

export const runtime = "nodejs";

/**
 * Excel (default) or CSV of every community (active and retired), with the
 * same household counts as the Communities screen and the mobilisers assigned
 * to each (from the users' `communities`). Director, Programme Manager, MIS.
 */
export async function GET(req: Request) {
  try {
    await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const rows0 = await listSettlements({ includeInactive: true });

    // Same aggregation as GET /api/settlements, so the numbers match the screen.
    const counts = await (await surveysCol())
      .aggregate<{ _id: string; n: number; done: number }>([
        { $group: { _id: "$settlementCode", n: { $sum: 1 }, done: { $sum: { $cond: [{ $eq: ["$status", "complete"] }, 1, 0] } } } },
      ])
      .toArray();
    const byCode = new Map(counts.map((c) => [c._id, c]));
    const cms = await (await usersCol())
      .find({ role: "cm" }, { projection: { name: 1, mobiliserCode: 1, communities: 1, active: 1 } })
      .sort({ name: 1 })
      .toArray();

    const head = [
      "Code", "Community", "Household ID prefix", "Active", "Display order",
      "Households surveyed (complete)", "Other surveys (partial / refused)", "All surveys",
      "Mobilisers assigned", "Active mobilisers assigned", "Assigned mobilisers", "Created on", "Last updated",
    ];
    const rows = rows0.map((s) => {
      const c = byCode.get(s.code);
      const all = c?.n ?? 0;
      const done = c?.done ?? 0;
      const assigned = cms.filter((u) => (u.communities ?? []).includes(s.code));
      return [
        s.code, s.label, s.hhPrefix, yesNo(s.active), s.order,
        done, all - done, all,
        assigned.length, assigned.filter((u) => u.active !== false).length,
        assigned.map((u) => `${u.name}${u.mobiliserCode ? ` (${u.mobiliserCode})` : ""}${u.active === false ? " – inactive" : ""}`).join(", "),
        istStamp(s.createdAt), istStamp(s.updatedAt),
      ];
    });

    return tableResponse({
      head,
      rows,
      widths: [22, 28, 10, 8, 8, 14, 14, 10, 11, 11, 50, 17, 17],
      sheetName: "Communities",
      filename: `communities-${fileDate()}`,
      format: exportFormat(p),
    });
  } catch (e) {
    return handleError(e);
  }
}
