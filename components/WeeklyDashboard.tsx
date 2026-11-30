import Link from "next/link";
import { Card } from "@/components/ui";
import { ProgressRing, StatTile, HBars } from "@/components/charts";
import { istDateTimeLabel } from "@/lib/time";

interface Split {
  code: string;
  label: string;
  week: number;
  cumulative: number;
}
/**
 * A dashboard as computed by lib/weekly/dashboard.ts — live, or frozen inside
 * a saved report. Fields added later are optional so older snapshots (no
 * scope / asOf, and still carrying the retired daily-report survey, urgent
 * and follow-up totals) render without them.
 */
interface Dash {
  /** Whose numbers these are; absent in snapshots saved before CM reports were scoped (all programme-wide). */
  scope?: "programme" | "cm";
  /** When the figures were computed (ISO). */
  asOf?: string;
  /** Last day (YYYY-MM-DD) the cumulative figures count up to. */
  cumulativeUpTo?: string;
  settlementsCovered: number;
  totalSettlements: number;
  mobiliserDeployment: number;
  totalMobilisers: number;
  householdsWeek: number;
  householdsCumulative: number;
  targetHouseholds: number;
  followupHouseholds: number;
  urgentHealth: number;
  pregnant: number;
  /** Split of `pregnant`; absent in reports saved before the split. */
  pregnantWomen?: number;
  mothersWithNewborn?: number;
  entitlementGaps: number;
  pwd: number;
  widow: number;
  targets: Record<string, number>;
  settlementSplit: Split[];
  dailyReports: number;
  /** CMs who filed a daily report in the period. */
  dailyReporters?: number;
}

/** "2026-10-31" → "31 Oct 2026", read as a calendar day (no time zone shift). */
function dayLabel(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

const TG_LABEL: Record<string, string> = {
  children_0_3: "Children 0–3",
  children_4_12: "Children 4–12",
  youth: "Youth 13–24",
  women: "Women 15–49",
  elderly: "Elderly 60+",
};
const TG_COLOR: Record<string, string> = {
  children_0_3: "bg-sky-500",
  children_4_12: "bg-amber-500",
  youth: "bg-indigo-500",
  women: "bg-pink-500",
  elderly: "bg-emerald-500",
};

/** A Card that becomes a link when it has somewhere to go. */
function CardLink({ href, children }: { href?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className="block transition hover:-translate-y-0.5 hover:shadow-md">
      <Card>{children}</Card>
    </Link>
  ) : (
    <Card>{children}</Card>
  );
}

function Ring({
  value,
  max,
  label,
  color = "text-teal-600",
  href,
  maxLabel,
}: {
  value: number;
  max: number;
  label: string;
  color?: string;
  href?: string;
  /** Words under the ring after the max ("of 1600 target"); defaults to "of <max>". */
  maxLabel?: string;
}) {
  const wrap = (inner: React.ReactNode) =>
    href ? (
      <Link href={href} className="block transition hover:-translate-y-0.5 hover:shadow-md">
        {inner}
      </Link>
    ) : (
      inner
    );
  return wrap(
    <Card className="flex items-center gap-4">
      <ProgressRing value={value} max={max} size={96} stroke={10} color={color}>
        <span className="text-lg font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
          {value}
        </span>
        <span className="text-[10px] text-zinc-400">{maxLabel || `of ${max}`}</span>
      </ProgressRing>
      <div>
        <p className="text-sm font-medium leading-tight text-zinc-600 dark:text-zinc-300">
          {label}
        </p>
        <p className="mt-0.5 text-xs tabular-nums text-zinc-400">
          {max > 0 ? Math.round((value / max) * 100) : 0}%
        </p>
        {href && <p className="mt-1 text-[11px] font-medium text-teal-600 dark:text-teal-400">View →</p>}
      </div>
    </Card>
  );
}

export default function WeeklyDashboard({
  dashboard,
  periodLabel = "week",
  basePath,
  range,
  scope = "programme",
  ownerName,
}: {
  dashboard: Dash | null;
  periodLabel?: string;
  /**
   * Area prefix ("/mis"). When set, the boxes become links to the survey list
   * or case module behind each number. Inside a saved report the dashboard is
   * a snapshot of a past period, so those pages leave this out.
   */
  basePath?: string;
  /** The period shown, as India dates — used to open the survey list for just that period. */
  range?: { from: string; to: string };
  /**
   * Whose report this is: "cm" for a Community Mobiliser's own report. The
   * figures' own `scope` wins; an old CM snapshot without one holds
   * programme-wide figures and is labelled as such.
   */
  scope?: "programme" | "cm";
  /**
   * Author of the report when someone else is reading it (a reviewer). CM
   * figures are then labelled with the author's name, not "Your".
   */
  ownerName?: string | null;
}) {
  if (!dashboard) return null;
  const d = dashboard;
  const link = (path: string) => (basePath ? `${basePath}${path}` : undefined);
  const canSeeUsers = basePath === "/mis" || basePath === "/director";
  const split = Array.isArray(d.settlementSplit) ? d.settlementSplit : [];
  const maxCum = Math.max(1, ...split.map((s) => s.cumulative));
  // Snapshots saved before scoping were all computed for the whole programme.
  const isCm = (d.scope || "programme") === "cm";
  const oldProgrammeSnapshot = scope === "cm" && !isCm;
  // "Your …" on the mobiliser's own form; "<name>'s …" for anyone reviewing it.
  const whose = (cm: string) =>
    ownerName ? cm.replace(/^Your /, `${ownerName}'s `).replace(/\byou\b/, ownerName) : cm;
  const own = (programme: string, cm: string) => (isCm ? whose(cm) : programme);
  // A report passes its month ("in October 2026"); the live weekly page passes
  // "week", which reads as "this week".
  const period = periodLabel.startsWith("in ") ? periodLabel : `this ${periodLabel}`;
  const upTo = d.cumulativeUpTo ? `up to ${dayLabel(d.cumulativeUpTo)}` : "cumulative";

  return (
    <div className="space-y-4">
      <div className="text-xs text-zinc-500 dark:text-zinc-400">
        <p>
          <span className="font-medium text-zinc-700 dark:text-zinc-300">
            {isCm ? whose("Your own surveys, cases and daily reports") : "Whole programme, all mobilisers"}
          </span>
          {d.asOf && <> · Figures as of {istDateTimeLabel(d.asOf)}</>}
        </p>
        {oldProgrammeSnapshot && (
          <p className="mt-1 text-amber-700 dark:text-amber-400">
            Saved before reports counted only the mobiliser&apos;s own work: these are whole-programme figures.
          </p>
        )}
      </div>

      {/* Coverage rings */}
      <div className={`grid gap-4 ${isCm ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
        <Ring
          value={d.settlementsCovered}
          max={d.totalSettlements}
          label={own(`Settlements covered ${period}`, `Settlements you covered ${period}`)}
          href={link("/communities")}
        />
        {!isCm && (
          <Ring
            value={d.mobiliserDeployment}
            max={d.totalMobilisers}
            label={`Mobilisers active ${period}`}
            color="text-indigo-500"
            href={canSeeUsers ? link("/users") : undefined}
          />
        )}
        <Ring
          value={d.householdsCumulative}
          max={d.targetHouseholds}
          maxLabel={isCm ? `of ${d.targetHouseholds} programme target` : undefined}
          label={own(`Households surveyed ${upTo}`, `Your households surveyed ${upTo}`)}
          color="text-emerald-500"
          href={link("/surveys?status=complete")}
        />
      </div>

      {/* Headline tiles */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        <StatTile
          label={own(`Households surveyed ${period}`, `Your households surveyed ${period}`)}
          value={d.householdsWeek}
          href={link(range ? `/surveys?status=complete&from=${range.from}&to=${range.to}` : "/surveys?status=complete")}
        />
        <StatTile
          label={own("Households need follow-up", "Your households needing follow-up")}
          value={d.followupHouseholds}
          href={link("/cases/all?status=open")}
        />
        <StatTile
          label={own("Urgent health cases", "Your urgent health cases")}
          value={d.urgentHealth}
          tone={d.urgentHealth > 0 ? "alert" : "normal"}
          href={link("/cases/health?status=open&priority=urgent")}
        />
        {d.pregnantWomen !== undefined && d.mothersWithNewborn !== undefined ? (
          <>
            <StatTile
              label={own("Pregnant women", "Pregnant women (your cases)")}
              value={d.pregnantWomen}
              tone={d.pregnantWomen > 0 ? "warn" : "normal"}
              href={link("/cases/maternal?status=open&segment=pregnant")}
            />
            <StatTile
              label={own("Mothers with newborn", "Mothers with newborn (your cases)")}
              value={d.mothersWithNewborn}
              tone={d.mothersWithNewborn > 0 ? "warn" : "normal"}
              href={link("/cases/maternal?status=open&segment=newborn_mother")}
            />
          </>
        ) : (
          <StatTile
            label={own("Pregnant / new mothers", "Pregnant / new mothers (your cases)")}
            value={d.pregnant}
            tone={d.pregnant > 0 ? "warn" : "normal"}
            href={link("/cases/maternal?status=open")}
          />
        )}
        <StatTile
          label={own("Entitlement gaps", "Your entitlement gaps")}
          value={d.entitlementGaps}
          href={link("/cases/entitlements?status=open")}
        />
        <StatTile
          label={own("PWD households", "Your PWD households")}
          value={d.pwd}
          hint={`${d.widow} widow / single women`}
          href={link("/surveys?status=complete&pwd=1")}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Target groups bar chart */}
        <Card>
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">
            {own("Target groups", "Target groups in your households")} ({upTo})
          </p>
          <HBars
            data={Object.entries(d.targets || {}).map(([k, v]) => ({
              label: TG_LABEL[k] || k,
              value: v,
              className: TG_COLOR[k] || "bg-teal-500",
            }))}
          />
        </Card>

        {/* Settlement coverage: cumulative track + this-period overlay */}
        <Card>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">
            {own("Settlement coverage", "Your settlement coverage")}
          </p>
          <p className="mb-3 flex items-center gap-3 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm bg-teal-600" /> {period}
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm bg-teal-200 dark:bg-teal-900" />{" "}
              {upTo}
            </span>
          </p>
          <div className="space-y-2">
            {split.map((s) => {
              const row = (
              <>
                <div
                  className="w-32 shrink-0 truncate text-xs text-zinc-500 dark:text-zinc-400"
                  title={s.label}
                >
                  {s.label}
                </div>
                <div className="relative h-5 flex-1 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-900">
                  <div
                    className="absolute inset-y-0 left-0 rounded-md bg-teal-200 dark:bg-teal-900"
                    style={{ width: `${(s.cumulative / maxCum) * 100}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 rounded-md bg-teal-600"
                    style={{
                      width: `${Math.max((s.week / maxCum) * 100, s.week > 0 ? 3 : 0)}%`,
                    }}
                  />
                </div>
                <div className="w-16 shrink-0 text-right text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                  <span className="font-semibold">{s.week}</span>
                  <span className="text-zinc-400"> / {s.cumulative}</span>
                </div>
              </>
              );
              const href = link(`/surveys?settlement=${encodeURIComponent(s.code)}`);
              return href ? (
                <Link
                  key={s.code}
                  href={href}
                  className="-mx-1.5 flex items-center gap-3 rounded px-1.5 py-0.5 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                >
                  {row}
                </Link>
              ) : (
                <div key={s.code} className="flex items-center gap-3">
                  {row}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* CM daily reports. The daily form no longer asks for survey, urgent-case or
          follow-up numbers, so older snapshots' totals for those are not shown. */}
      <CardLink href={canSeeUsers ? link("/reports") : undefined}>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
          {own("CM daily reports", "Your daily reports")} ({period})
        </p>
        <div className="grid grid-cols-2 gap-2 text-center text-xs">
          <div>
            <p className="text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
              {d.dailyReports ?? 0}
            </p>
            <p className="text-zinc-500">Reports filed</p>
          </div>
          {!isCm && d.dailyReporters !== undefined && (
            <div>
              <p className="text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {d.dailyReporters}
              </p>
              <p className="text-zinc-500">CMs who filed</p>
            </div>
          )}
        </div>
        {canSeeUsers && <p className="mt-2 text-center text-[11px] font-medium text-teal-600 dark:text-teal-400">Open the daily reports →</p>}
      </CardLink>
    </div>
  );
}
