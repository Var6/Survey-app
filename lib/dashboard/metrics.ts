import { ObjectId } from "mongodb";
import { casesCol, surveysCol, usersCol } from "@/lib/models";
import { settlementLabels } from "@/lib/settlements";
import { MODULE_LIST } from "@/lib/cases/modules";
import { classifyMaternalCases } from "@/lib/cases/store";
import {
  HIGH_PRIORITY,
  TARGET_HOUSEHOLDS,
  completeSurveyFilter,
  countBirthCertificates,
  countCasesFor,
  countCompleteSurveys,
  countFamilyMembers,
  countFollowupHouseholds,
  countIncompleteSurveys,
  type BirthCertificates,
  type FamilyMembers,
} from "./definitions";
import { SEGMENTS } from "@/lib/cases/segments";
import type { UserDoc } from "@/lib/models";

/**
 * Programme dashboard.
 *
 * Every case tile is defined by a *link*: the module and filter string it
 * opens. The number on the tile is counted with the very same filter builder
 * that the opened page uses, so the tile and the page cannot disagree. (The
 * old dashboard counted raw survey answers while the modules counted cases,
 * which is why the figures differed.)
 *
 * With a community chosen, every figure is narrowed to that community and
 * every link carries `settlement=<code>`, so the opened page still agrees.
 */

export interface Tile {
  key: string;
  label: string;
  value: number;
  hint?: string;
  tone?: "normal" | "warn" | "alert";
  /** Module page to open ("all" = every module). Omitted = not clickable. */
  module?: string;
  /** Filter query string for that page. */
  query?: string;
}

export interface DashboardMetrics {
  /** The community every figure is narrowed to; null = all communities. */
  settlement: { code: string; label: string } | null;
  /**
   * Households with a COMPLETE survey; `incomplete` are still being filled in.
   * `allCommunities` is the programme-wide count (equal to `count` when no
   * community is chosen), so one community can be shown as a share of it.
   */
  householdsSurveyed: {
    count: number;
    target: number;
    percent: number;
    incomplete: number;
    allCommunities: number;
  };
  /** Distinct mobilisers (any surveying account) behind those complete surveys. */
  mobilisers: number;
  /** Distinct households with at least one open case. */
  householdsFollowup: number;
  /** Case-based, clickable tiles. */
  tiles: Tile[];
  /** Survey-based figures that have no case module behind them. */
  pwd: { total: number; children: number; adults: number; households: number };
  directorIntervention: number;
  /** Open maternal cases created before the pregnant / newborn split. */
  maternalUnclassified: number;
  /** Open case load per module (donut + legend), clickable. */
  needsByCategory: { key: string; label: string; value: number; module: string; query: string }[];
  /** Surveys per settlement (for the settlement bar chart); one row when a community is chosen. */
  bySettlement: { code: string; label: string; value: number; mobilisers: number }[];
  /** Surveys per mobiliser — only filled when a community is chosen. */
  byMobiliser: { id: string; name: string; value: number }[];
  /** Family member details from the member lists. */
  family: FamilyMembers;
  /** Birth certificates: household answer, and per child where recorded. */
  birthCertificates: BirthCertificates;
}

type Actor = Pick<UserDoc, "_id" | "role">;

export interface DashboardOptions {
  /** Narrow every figure to one community. Validate the code before calling. */
  settlementCode?: string;
}

export async function computeDashboardMetrics(
  user: Actor,
  opts: DashboardOptions = {}
): Promise<DashboardMetrics> {
  const surveys = await surveysCol();
  const cases = await casesCol();
  const settlementCode = opts.settlementCode || undefined;
  // The community as a list flag: ANDed into every survey count and every
  // case filter, and carried by every link.
  const scope = settlementCode ? `settlement=${encodeURIComponent(settlementCode)}` : "";
  const scoped = (flags: string) => [flags, scope].filter(Boolean).join("&");
  const settlementMatch = settlementCode ? { settlementCode } : {};

  // Maternal cases created before the pregnant / newborn split have no group
  // yet, which made both tiles read 0. Sort them once, automatically.
  try {
    await classifyMaternalCases();
  } catch (e) {
    console.error("[dashboard] could not classify maternal cases:", e);
  }
  // Survey tiles count complete surveys with the same filter their link opens.
  const surveyCount = (flags: string) => countCompleteSurveys(scoped(flags));

  const count = (query: string, module?: string) => countCasesFor(user, query, module);

  const baseTiles: Omit<Tile, "value">[] = [
    { key: "open", label: "Open action cases", module: "all", query: "status=open" },
    {
      key: "urgent",
      label: "Urgent / high priority",
      module: "all",
      query: `status=open&priority=${HIGH_PRIORITY}`,
      tone: "warn",
    },
    { key: "overdue", label: "Overdue follow-ups", module: "all", query: "status=overdue", tone: "alert" },
    {
      key: "review",
      label: "Closure requests awaiting review",
      module: "all",
      query: "status=open&closure=pending",
      tone: "warn",
    },
    {
      key: "out_of_school",
      label: "Out-of-school children",
      module: "education",
      query: "status=open&segment=out_of_school",
      tone: "warn",
    },
    {
      key: "dropout",
      label: "Dropout children",
      module: "education",
      query: "status=open&segment=dropout",
      tone: "warn",
    },
    {
      key: "pregnant",
      label: "Pregnant women",
      module: "maternal",
      query: "status=open&segment=pregnant",
    },
    {
      key: "newborn_mother",
      label: "Mothers with newborn",
      module: "maternal",
      query: "status=open&segment=newborn_mother",
    },
    {
      key: "pending_docs",
      label: "Pending social security & docs",
      module: "entitlements",
      query: "status=open",
    },
    {
      key: "birth_certificate",
      label: "Open birth certificate cases",
      module: "entitlements",
      query: "status=open&subcategory=birth_certificate",
    },
  ];
  const tileDefs = baseTiles.map((t) => ({ ...t, query: scoped(t.query!) }));

  const [
    householdsSurveyed,
    allCommunities,
    incompleteSurveys,
    tileValues,
    maternalUnclassified,
    householdsFollowup,
    moduleAgg,
    pwdAgg,
    surveyorAgg,
    directorIntervention,
    pwdHouseholds,
    family,
    birthCertificates,
  ] = await Promise.all([
    surveyCount(""),
    settlementCode ? countCompleteSurveys() : null,
    countIncompleteSurveys({ settlementCode }),
    Promise.all(tileDefs.map((t) => count(t.query!, t.module))),
    count(scoped("status=open&segment=maternal_unspecified"), "maternal"),
    countFollowupHouseholds({ settlementCode }),
    cases
      .aggregate([
        { $match: { closed: false, ...settlementMatch } },
        { $group: { _id: "$module", n: { $sum: 1 } } },
      ])
      .toArray(),
    surveys
      .aggregate([
        { $match: completeSurveyFilter(scope) },
        {
          $project: {
            pwd: {
              $filter: {
                input: { $ifNull: ["$members", []] },
                as: "m",
                cond: { $in: ["$$m.member_disability", ["yes_cert", "yes_no_cert"]] },
              },
            },
          },
        },
        {
          $project: {
            total: { $size: "$pwd" },
            children: {
              $size: {
                $filter: {
                  input: "$pwd",
                  as: "m",
                  cond: {
                    $lt: [
                      { $convert: { input: "$$m.member_age", to: "int", onError: 99, onNull: 99 } },
                      18,
                    ],
                  },
                },
              },
            },
          },
        },
        { $group: { _id: null, total: { $sum: "$total" }, children: { $sum: "$children" } } },
      ])
      .toArray(),
    // Complete surveys per community and surveyor: gives the settlement bars,
    // the per-mobiliser bars for one community and the mobiliser count.
    surveys
      .aggregate([
        { $match: completeSurveyFilter(scope) },
        { $group: { _id: { s: "$settlementCode", m: "$mobiliserId" }, value: { $sum: 1 } } },
      ])
      .toArray(),
    // Escalated to the Director — a survey flag, counted with the same
    // filter as the survey list the tile opens.
    surveyCount("escalated=1"),
    surveyCount("pwd=1"),
    countFamilyMembers(settlementMatch),
    countBirthCertificates(settlementMatch),
  ]);

  const tiles: Tile[] = tileDefs.map((t, i) => ({ ...t, value: tileValues[i] }));
  const pwdTotal = (pwdAgg[0]?.total as number) || 0;
  const pwdChildren = (pwdAgg[0]?.children as number) || 0;

  const openByModule = new Map(moduleAgg.map((m) => [m._id as string, m.n as number]));
  const needsByCategory = MODULE_LIST.map((m) => ({
    key: m.key,
    label: m.short,
    value: openByModule.get(m.key) || 0,
    module: m.key,
    query: scoped("status=open"),
  }));

  const labels = await settlementLabels();
  const perSettlement = new Map<string, { value: number; mobilisers: number }>();
  const perMobiliser = new Map<string, number>();
  for (const row of surveyorAgg) {
    const id = row._id as { s?: string; m?: unknown };
    const code = id.s || "unknown";
    const cur = perSettlement.get(code) || { value: 0, mobilisers: 0 };
    perSettlement.set(code, { value: cur.value + (row.value as number), mobilisers: cur.mobilisers + 1 });
    const mob = String(id.m ?? "");
    perMobiliser.set(mob, (perMobiliser.get(mob) || 0) + (row.value as number));
  }
  const bySettlement = [...perSettlement]
    .map(([code, v]) => ({ code, label: labels[code] || code, ...v }))
    .sort((a, b) => b.value - a.value);

  // For one community, who surveyed it (names in one query).
  let byMobiliser: DashboardMetrics["byMobiliser"] = [];
  if (settlementCode && perMobiliser.size) {
    const ids = [...perMobiliser.keys()].filter((k) => ObjectId.isValid(k)).map((k) => new ObjectId(k));
    const users = await usersCol();
    const names = new Map(
      (await users.find({ _id: { $in: ids } }, { projection: { name: 1 } }).toArray()).map((u) => [
        String(u._id),
        u.name,
      ])
    );
    byMobiliser = [...perMobiliser]
      .map(([id, value]) => ({ id, name: names.get(id) || "Unknown account", value }))
      .sort((a, b) => b.value - a.value);
  }

  return {
    settlement: settlementCode ? { code: settlementCode, label: labels[settlementCode] || settlementCode } : null,
    householdsSurveyed: {
      count: householdsSurveyed,
      target: TARGET_HOUSEHOLDS,
      percent: Math.round((householdsSurveyed / TARGET_HOUSEHOLDS) * 100),
      incomplete: incompleteSurveys,
      allCommunities: allCommunities ?? householdsSurveyed,
    },
    mobilisers: perMobiliser.size,
    householdsFollowup,
    tiles,
    pwd: {
      total: pwdTotal,
      children: pwdChildren,
      adults: pwdTotal - pwdChildren,
      households: pwdHouseholds,
    },
    directorIntervention,
    maternalUnclassified,
    needsByCategory,
    bySettlement,
    byMobiliser,
    family,
    birthCertificates,
  };
}

export { SEGMENTS };
