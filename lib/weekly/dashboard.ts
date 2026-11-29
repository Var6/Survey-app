import type { Filter, ObjectId } from "mongodb";
import { surveysCol, reportsCol, type ReportDoc } from "@/lib/models";
import { listSettlements } from "@/lib/settlements";
import { periodLastDay } from "@/lib/time";
import {
  TARGET_HOUSEHOLDS,
  completeSurveyMatch,
  countActiveMobilisers,
  countCasesFor,
  countCompleteSurveys,
  countFollowupHouseholds,
  countTargetGroups,
} from "@/lib/dashboard/definitions";

/**
 * ISO-ish week bucket (Monday–Sunday) for a given date. Bounds are UTC days
 * picked with server-local getters, not India days; in the data so far that
 * moves no survey (none is created 00:00–05:30 IST), so it is left as is.
 */
export function weekOf(date: Date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dow = d.getUTCDay() || 7; // Mon=1..Sun=7
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - (dow - 1));
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  sunday.setUTCHours(23, 59, 59, 999);

  // ISO week number
  const target = new Date(monday);
  target.setUTCDate(target.getUTCDate() + 3); // Thursday of this week
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(
      (target.getTime() - firstThursday.getTime()) / 86400000 / 7
    );
  const year = target.getUTCFullYear();
  const reportId = `PMW-${year}-${String(week).padStart(2, "0")}`;
  return { weekStart: monday, weekEnd: sunday, week, year, reportId };
}

/** Whose numbers a dashboard holds: the whole programme or one CM's own work. */
export type DashboardScope = "programme" | "cm";

export interface DashboardOpts {
  /** Count only this Community Mobiliser's surveys, cases and daily reports. */
  mobiliserId?: ObjectId;
}

/**
 * Weekly / monthly dashboard. Every figure that the programme dashboard also
 * shows is counted the same way (see lib/dashboard/definitions.ts): complete
 * surveys for households, the case list's own filter for case figures, the
 * member list for people. "This period" numbers use [start, end]; cumulative
 * survey numbers count up to `end`, so a past period reads as it stood then.
 * Case figures (open / urgent) are live: they are as of `asOf`.
 *
 * With `mobiliserId` the survey, case and daily-report figures are that CM's
 * own (scope "cm"); settlement and mobiliser totals stay programme-wide.
 */
export async function computeDashboard(weekStart: Date, weekEnd: Date, opts: DashboardOpts = {}) {
  const surveys = await surveysCol();
  const reports = await reportsCol();
  const mobiliserId = opts.mobiliserId;
  const scope: DashboardScope = mobiliserId ? "cm" : "programme";
  const inWeek = completeSurveyMatch({ mobiliserId, from: weekStart, to: weekEnd });
  const upToEnd = completeSurveyMatch({ mobiliserId, to: weekEnd });
  const actor = (mobiliserId ? { _id: mobiliserId, role: "cm" } : { _id: undefined, role: "director" }) as never;
  const cases = (q: string, module?: string) => countCasesFor(actor, q, module);
  // Daily reports by the day they are FOR (periodDate, stored as that day's
  // 00:00Z), not the day they were typed in. CM reports only; older ones
  // carry no authorRole and are all CM. PM daily updates are not field work.
  const dailyMatch: Filter<ReportDoc> = {
    period: "daily",
    $or: [{ authorRole: "cm" }, { authorRole: { $exists: false } }],
    periodDate: { $gte: weekStart, $lte: weekEnd },
    ...(mobiliserId ? { mobiliserId } : {}),
  };

  const [
    householdsWeek,
    householdsCumulative,
    urgentHealth,
    maternalOpen,
    pregnantWomen,
    mothersWithNewborn,
    entitlementGaps,
    followupHouseholds,
    pwd,
    widow,
    targets,
    settlementRows,
    totalMobilisers,
  ] = await Promise.all([
    surveys.countDocuments(inWeek),
    countCompleteSurveys({ mobiliserId, to: weekEnd }),
    cases("status=open&priority=urgent", "health"),
    cases("status=open", "maternal"),
    cases("status=open&segment=pregnant", "maternal"),
    cases("status=open&segment=newborn_mother", "maternal"),
    cases("status=open", "entitlements"),
    countFollowupHouseholds({ mobiliserId }),
    countCompleteSurveys({ mobiliserId, to: weekEnd, flags: "pwd=1" }),
    surveys.countDocuments({ ...upToEnd, "data.has_widow_single_woman": "yes" }),
    countTargetGroups(upToEnd),
    listSettlements(),
    countActiveMobilisers(),
  ]);

  const settlementsCovered = (await surveys.distinct("settlementCode", inWeek)).length;

  const mobIds = new Set<string>();
  (await surveys.distinct("mobiliserId", inWeek)).forEach((id) => mobIds.add(String(id)));
  (await reports.distinct("mobiliserId", dailyMatch)).forEach((id) => mobIds.add(String(id)));

  const weekBy = await surveys
    .aggregate([{ $match: inWeek }, { $group: { _id: "$settlementCode", n: { $sum: 1 } } }])
    .toArray();
  const cumBy = await surveys
    .aggregate([{ $match: upToEnd }, { $group: { _id: "$settlementCode", n: { $sum: 1 } } }])
    .toArray();
  const weekMap = new Map(weekBy.map((x) => [String(x._id), x.n as number]));
  const cumMap = new Map(cumBy.map((x) => [String(x._id), x.n as number]));
  const settlementSplit = settlementRows.map((s) => ({
    code: s.code,
    label: s.label,
    week: weekMap.get(s.code) || 0,
    cumulative: cumMap.get(s.code) || 0,
  }));

  // The daily form (DAILY_UPDATE_SECTIONS) collects no survey, urgent-case or
  // follow-up numbers any more, so only the reports themselves are counted;
  // surveys come from the app's own count above.
  const drAgg = await reports
    .aggregate([
      { $match: dailyMatch },
      { $group: { _id: null, count: { $sum: 1 }, authors: { $addToSet: "$mobiliserId" } } },
    ])
    .toArray();
  const daily = drAgg[0] || { count: 0, authors: [] };

  return {
    scope,
    /** When these figures were worked out (ISO). A saved report keeps the time it was frozen. */
    asOf: new Date().toISOString(),
    /** Last day (YYYY-MM-DD) the cumulative figures count up to. */
    cumulativeUpTo: periodLastDay(weekEnd),
    settlementsCovered,
    totalSettlements: settlementRows.length,
    mobiliserDeployment: mobIds.size,
    totalMobilisers: mobiliserId ? 1 : totalMobilisers,
    householdsWeek,
    householdsCumulative,
    targetHouseholds: TARGET_HOUSEHOLDS,
    followupHouseholds,
    urgentHealth,
    // Pregnant women and mothers with a newborn are both maternal cases.
    pregnant: maternalOpen,
    pregnantWomen,
    mothersWithNewborn,
    entitlementGaps,
    pwd,
    widow,
    targets: {
      children_0_3: targets.children_0_3,
      children_4_12: targets.children_4_12,
      youth: targets.youth,
      women: targets.women,
      elderly: targets.elderly,
    },
    settlementSplit,
    dailyReports: daily.count as number,
    /** CMs who filed at least one daily report in the period. */
    dailyReporters: (daily.authors as unknown[]).length,
    /** The period's end (not the time computed; see asOf). Kept for saved reports. */
    computedAt: weekEnd,
  };
}
