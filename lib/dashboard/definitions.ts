import type { ObjectId } from "mongodb";
import { casesCol, surveysCol, usersCol } from "@/lib/models";
import { buildSurveyFilter } from "@/lib/surveys";
import { buildCaseFilter, cmScopeClause, parseCaseQuery } from "@/lib/cases/query";
import type { UserDoc } from "@/lib/models";

/**
 * One definition for every figure that more than one page shows. The
 * programme dashboard, the weekly / monthly dashboard, the case overview and
 * the community list all read these, so the same word never means two numbers.
 *
 *  - A household is "surveyed" when its survey is COMPLETE. Partial surveys are
 *    still being filled in; no case is made and nothing is pushed to Frappe
 *    until they are complete.
 *  - "Urgent / high priority" is priority urgent OR high, everywhere.
 *  - People counts (children, youth, women, elderly, disability) come from the
 *    household member list, the same list the cases and the Frappe push use.
 *  - Survey dates are the survey's createdAt (the date the list filters on).
 *
 * Labels for the household count, so each screen says which one it shows:
 *  - "Households surveyed (complete)"   — all complete surveys, no date limit
 *  - "Households surveyed in <period>"  — complete, created inside the period
 *  - "Households surveyed up to <date>" — complete, created on or before <date>
 *    (a report for a past month counts up to that month's end, not to today)
 * Prefix "Your" / "My" when the figure is one mobiliser's own.
 */

export const TARGET_HOUSEHOLDS = 1600;
export const HIGH_PRIORITY = "urgent,high";

/** Query flags that make every survey count / link use complete surveys only. */
export const COMPLETE_FLAG = "status=complete";

const asDirector = { _id: undefined, role: "director" } as unknown as UserDoc;

/** Survey filter for a count or a link, always complete surveys. Extra flags are ANDed. */
export function completeSurveyFilter(flags = ""): Record<string, unknown> {
  const p = new URLSearchParams(flags);
  p.set("status", "complete");
  return buildSurveyFilter(asDirector, p);
}

export interface SurveyCountOpts {
  /** Only this mobiliser's surveys. */
  mobiliserId?: ObjectId;
  /** Created on or after this instant. */
  from?: Date;
  /** Created on or before this instant. */
  to?: Date;
  /** Extra list flags ("pwd=1"), ANDed. */
  flags?: string;
}

/** Complete-survey filter narrowed to one mobiliser and / or a createdAt window. */
export function completeSurveyMatch(opts: SurveyCountOpts = {}): Record<string, unknown> {
  const filter = completeSurveyFilter(opts.flags || "");
  if (opts.mobiliserId) filter.mobiliserId = opts.mobiliserId;
  const range: Record<string, Date> = {};
  if (opts.from) range.$gte = opts.from;
  if (opts.to) range.$lte = opts.to;
  if (Object.keys(range).length) filter.createdAt = range;
  return filter;
}

/**
 * THE household count: complete surveys, optionally for one mobiliser and a
 * createdAt window. A plain string is the older call form (list flags only).
 */
export async function countCompleteSurveys(opts: SurveyCountOpts | string = {}): Promise<number> {
  const surveys = await surveysCol();
  const o = typeof opts === "string" ? { flags: opts } : opts;
  return surveys.countDocuments(completeSurveyMatch(o));
}

/** Surveys that exist but are not complete yet (partial / refused midway). */
export async function countIncompleteSurveys(
  opts: { mobiliserId?: ObjectId; settlementCode?: string } = {}
): Promise<number> {
  const surveys = await surveysCol();
  return surveys.countDocuments({
    status: { $ne: "complete" },
    ...(opts.mobiliserId ? { mobiliserId: opts.mobiliserId } : {}),
    ...(opts.settlementCode ? { settlementCode: opts.settlementCode } : {}),
  });
}

/** Active mobilisers (CMs) — the denominator for "mobilisers active". */
export async function countActiveMobilisers(): Promise<number> {
  const users = await usersCol();
  return users.countDocuments({ role: "cm", active: { $ne: false } });
}

/**
 * A member's age in whole years, as every people count reads it: decimal ages
 * of babies (0.5 = six months) truncate to 0; a missing or unreadable age is -1
 * ("age not recorded"). `path` is the field path, e.g. "$members.member_age".
 */
export function memberAgeExpr(path: string) {
  return { $convert: { input: path, to: "int", onError: -1, onNull: -1 } };
}

const between = (lo: number, hi: number) => ({ $and: [{ $gte: ["$_age", lo] }, { $lte: ["$_age", hi] }] });
const countIf = (cond: unknown) => ({ $sum: { $cond: [cond, 1, 0] } });

export interface TargetGroups {
  children_0_3: number;
  children_4_12: number;
  youth: number;
  women: number;
  elderly: number;
}

/**
 * People in the target groups, counted from the member list of each complete
 * survey (age, and gender for women 15–49). Matches what the cases, the
 * disability figures and the Frappe push are built from.
 */
export async function countTargetGroups(match: Record<string, unknown> = {}): Promise<TargetGroups> {
  const surveys = await surveysCol();
  const rows = await surveys
    .aggregate([
      { $match: { ...completeSurveyFilter(), ...match } },
      { $unwind: "$members" },
      { $addFields: { _age: memberAgeExpr("$members.member_age") } },
      {
        $group: {
          _id: null,
          children_0_3: countIf(between(0, 3)),
          children_4_12: countIf(between(4, 12)),
          youth: countIf(between(13, 24)),
          women: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$members.member_gender", "female"] },
                    { $gte: ["$_age", 15] },
                    { $lte: ["$_age", 49] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          elderly: { $sum: { $cond: [{ $gte: ["$_age", 60] }, 1, 0] } },
        },
      },
    ])
    .toArray();
  const r = rows[0] || {};
  return {
    children_0_3: (r.children_0_3 as number) || 0,
    children_4_12: (r.children_4_12 as number) || 0,
    youth: (r.youth as number) || 0,
    women: (r.women as number) || 0,
    elderly: (r.elderly as number) || 0,
  };
}

export interface FamilyMembers {
  /** Everyone on the member lists of the complete surveys. */
  total: number;
  /** Complete surveys with at least one member listed (the average's denominator). */
  households: number;
  /** Members per household, one decimal. */
  averageHouseholdSize: number;
  gender: { female: number; male: number; other: number; notRecorded: number };
  /** Same age reading and bands as countTargetGroups, so 0–3 / 4–12 / 13–24 match it. */
  age: {
    a0_3: number;
    a4_12: number;
    a13_24: number;
    a25_59: number;
    a60_plus: number;
    unknown: number;
  };
  /** Women 15–49 — the same figure as the target group. */
  women15_49: number;
  disability: { total: number; withCertificate: number; withoutCertificate: number };
}

/** Family member details from the member lists of the complete surveys (one aggregation). */
export async function countFamilyMembers(match: Record<string, unknown> = {}): Promise<FamilyMembers> {
  const surveys = await surveysCol();
  const gender = (g: string) => countIf({ $eq: ["$members.member_gender", g] });
  const disability = (d: string) => countIf({ $eq: ["$members.member_disability", d] });
  const rows = await surveys
    .aggregate([
      { $match: { ...completeSurveyFilter(), ...match } },
      { $unwind: "$members" },
      { $addFields: { _age: memberAgeExpr("$members.member_age") } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          households: { $addToSet: "$_id" },
          female: gender("female"),
          male: gender("male"),
          other: gender("other"),
          a0_3: countIf(between(0, 3)),
          a4_12: countIf(between(4, 12)),
          a13_24: countIf(between(13, 24)),
          a25_59: countIf(between(25, 59)),
          a60_plus: countIf({ $gte: ["$_age", 60] }),
          unknown: countIf({ $lt: ["$_age", 0] }),
          women15_49: countIf({ $and: [{ $eq: ["$members.member_gender", "female"] }, between(15, 49)] }),
          yes_cert: disability("yes_cert"),
          yes_no_cert: disability("yes_no_cert"),
        },
      },
      { $addFields: { households: { $size: "$households" } } },
    ])
    .toArray();
  const r = rows[0] || {};
  const n = (k: string) => (r[k] as number) || 0;
  const total = n("total");
  const households = n("households");
  return {
    total,
    households,
    averageHouseholdSize: households ? Math.round((total / households) * 10) / 10 : 0,
    gender: {
      female: n("female"),
      male: n("male"),
      other: n("other"),
      notRecorded: total - n("female") - n("male") - n("other"),
    },
    age: {
      a0_3: n("a0_3"),
      a4_12: n("a4_12"),
      a13_24: n("a13_24"),
      a25_59: n("a25_59"),
      a60_plus: n("a60_plus"),
      unknown: n("unknown"),
    },
    women15_49: n("women15_49"),
    disability: {
      total: n("yes_cert") + n("yes_no_cert"),
      withCertificate: n("yes_cert"),
      withoutCertificate: n("yes_no_cert"),
    },
  };
}

/** Answers to the household question F6 "Do children have birth certificates?". */
export const BIRTH_CERT_HOUSEHOLD_OPTIONS = ["all", "some", "none", "no_children", "dont_know"] as const;
/** Answers to the per-child questions (member D8a, and the older 0–3 section I4). */
export const BIRTH_CERT_CHILD_OPTIONS = ["yes", "no", "applied", "dont_know"] as const;

type ChildCounts = Record<(typeof BIRTH_CERT_CHILD_OPTIONS)[number], number>;

export interface BirthCertificates {
  /**
   * Households per answer to F6. `not_asked` = no answer on record (the
   * question is only shown when the household has children 0–12).
   */
  households: Record<(typeof BIRTH_CERT_HOUSEHOLD_OPTIONS)[number] | "not_asked", number>;
  /** Children 0–12 (member list, same age reading) living in households per F6 answer. */
  children0_12ByHousehold: { all: number; some: number; none: number };
  /** Per-child member question (ages 0–18). `recorded` = members with any answer. */
  perChild: ChildCounts & { recorded: number; children0_18: number };
  /** Per-child answers in the older 0–3 child section — the same children, not extra ones. */
  legacy0_3: ChildCounts & { recorded: number };
}

/**
 * Birth certificates, as far as the data can say: the household answer (all /
 * some / none) and, only where it was asked, the per-child answer. One
 * aggregation with a facet per source.
 */
export async function countBirthCertificates(match: Record<string, unknown> = {}): Promise<BirthCertificates> {
  const surveys = await surveysCol();
  const [r] = await surveys
    .aggregate([
      { $match: { ...completeSurveyFilter(), ...match } },
      {
        $facet: {
          households: [{ $group: { _id: "$data.birth_cert_children", n: { $sum: 1 } } }],
          children: [
            { $unwind: "$members" },
            { $addFields: { _age: memberAgeExpr("$members.member_age") } },
            {
              $group: {
                _id: null,
                all: countIf({ $and: [between(0, 12), { $eq: ["$data.birth_cert_children", "all"] }] }),
                some: countIf({ $and: [between(0, 12), { $eq: ["$data.birth_cert_children", "some"] }] }),
                none: countIf({ $and: [between(0, 12), { $eq: ["$data.birth_cert_children", "none"] }] }),
                children0_18: countIf(between(0, 18)),
                ...Object.fromEntries(
                  BIRTH_CERT_CHILD_OPTIONS.map((o) => [
                    `pc_${o}`,
                    countIf({ $eq: ["$members.member_birth_certificate", o] }),
                  ])
                ),
              },
            },
          ],
          legacy: [
            { $unwind: "$children_0_3" },
            { $group: { _id: "$children_0_3.child_0_3_birth_certificate", n: { $sum: 1 } } },
          ],
        },
      },
    ])
    .toArray();

  const byAnswer = (rows: { _id: unknown; n: number }[] = []) =>
    new Map(rows.map((x) => [x._id == null || x._id === "" ? null : String(x._id), x.n]));
  const hh = byAnswer(r?.households);
  const leg = byAnswer(r?.legacy);
  const kids = (r?.children?.[0] || {}) as Record<string, number>;

  const households = Object.fromEntries(BIRTH_CERT_HOUSEHOLD_OPTIONS.map((o) => [o, hh.get(o) || 0])) as
    BirthCertificates["households"];
  const totalHouseholds = [...hh.values()].reduce((s, x) => s + x, 0);
  households.not_asked =
    totalHouseholds - BIRTH_CERT_HOUSEHOLD_OPTIONS.reduce((s, o) => s + households[o], 0);

  const perChild = Object.fromEntries(BIRTH_CERT_CHILD_OPTIONS.map((o) => [o, kids[`pc_${o}`] || 0])) as ChildCounts;
  const legacy0_3 = Object.fromEntries(BIRTH_CERT_CHILD_OPTIONS.map((o) => [o, leg.get(o) || 0])) as ChildCounts;
  const sum = (c: ChildCounts) => BIRTH_CERT_CHILD_OPTIONS.reduce((s, o) => s + c[o], 0);

  return {
    households,
    children0_12ByHousehold: { all: kids.all || 0, some: kids.some || 0, none: kids.none || 0 },
    perChild: { ...perChild, recorded: sum(perChild), children0_18: kids.children0_18 || 0 },
    legacy0_3: { ...legacy0_3, recorded: sum(legacy0_3) },
  };
}

type CaseActor = Pick<UserDoc, "_id" | "role">;

/**
 * Count cases for a link: the module and the filter string the link opens.
 * Same filter builder as the list, so the number and the page cannot differ.
 */
export async function countCasesFor(user: CaseActor, query: string, module?: string): Promise<number> {
  const params = new URLSearchParams(query);
  if (module && module !== "all") params.set("module", module);
  const cases = await casesCol();
  return cases.countDocuments(await buildCaseFilter(user, parseCaseQuery(params)));
}

/**
 * Distinct households with at least one open case (one CM's own cases when
 * given; one community's when given).
 */
export async function countFollowupHouseholds(
  opts: { mobiliserId?: ObjectId; settlementCode?: string } = {}
): Promise<number> {
  const cases = await casesCol();
  const and: Record<string, unknown>[] = [{ closed: false }];
  if (opts.mobiliserId) and.push(cmScopeClause(opts.mobiliserId));
  if (opts.settlementCode) and.push({ settlementCode: opts.settlementCode });
  const match = and.length > 1 ? { $and: and } : and[0];
  const r = await cases
    .aggregate([{ $match: match }, { $group: { _id: "$householdId" } }, { $count: "n" }])
    .toArray();
  return (r[0]?.n as number) || 0;
}
