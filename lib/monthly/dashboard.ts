import { casesCol } from "@/lib/models";
import { computeDashboard, type DashboardOpts } from "@/lib/weekly/dashboard";
import { cmScopeClause } from "@/lib/cases/query";
import { MODULE_LIST } from "@/lib/cases/modules";
import { defaultReportMonth } from "./month";
import { istToday } from "@/lib/time";

export { defaultReportMonth };

/** Calendar-month bucket for a given date, plus the PMM-YYYY-MM report id.
 *  `reportId` is the Programme Manager's id; other variants build their own
 *  from `year`/`month` via monthlyReportId() in ./variants. */
/** Month bucket for a "YYYY-MM" string; falls back to the default month. */
export function monthFromKey(key?: string | null) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key || "");
  const base = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15))
    : new Date(`${defaultReportMonth()}-15T00:00:00Z`);
  return monthOf(base);
}

/** Stored month bounds are UTC days (monthStart = the 1st 00:00Z). Reports are
 *  keyed on that, so it stays; an India-time window would move no survey today. */
export function monthOf(date: Date) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const monthStart = new Date(Date.UTC(y, m, 1, 0, 0, 0));
  const monthEnd = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
  const reportId = `PMM-${y}-${String(m + 1).padStart(2, "0")}`;
  return { monthStart, monthEnd, year: y, month: m + 1, reportId };
}

/** Per-module case activity for PMM Section G (Action cases & service follow-up). */
async function caseModuleStats(monthStart: Date, monthEnd: Date, opts: DashboardOpts = {}) {
  const col = await casesCol();
  const today = istToday();
  const agg = await col
    .aggregate([
      ...(opts.mobiliserId ? [{ $match: cmScopeClause(opts.mobiliserId) }] : []),
      {
        $group: {
          _id: "$module",
          newCases: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ["$createdAt", monthStart] }, { $lte: ["$createdAt", monthEnd] }] },
                1,
                0,
              ],
            },
          },
          completed: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$closed", true] },
                    { $gte: ["$closedAt", monthStart] },
                    { $lte: ["$closedAt", monthEnd] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          open: { $sum: { $cond: ["$closed", 0, 1] } },
          overdue: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$closed", false] },
                    { $gt: ["$dueDate", ""] },
                    { $lt: ["$dueDate", today] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ])
    .toArray();
  const byKey = new Map(agg.map((a) => [a._id as string, a]));
  return MODULE_LIST.map((m) => {
    const a = byKey.get(m.key);
    return {
      module: m.key,
      title: m.title,
      newCases: (a?.newCases as number) || 0,
      completed: (a?.completed as number) || 0,
      open: (a?.open as number) || 0,
      overdue: (a?.overdue as number) || 0,
    };
  });
}

/** Month dashboard. With `mobiliserId` (a CM's own report) every survey and
 *  case figure is that CM's own; see computeDashboard. */
export async function computeMonthlyDashboard(monthStart: Date, monthEnd: Date, opts: DashboardOpts = {}) {
  const base = await computeDashboard(monthStart, monthEnd, opts);
  const caseStats = await caseModuleStats(monthStart, monthEnd, opts);
  return { ...base, caseStats };
}
