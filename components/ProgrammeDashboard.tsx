"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { useSettlements } from "@/lib/useSettlements";
import type { DashboardMetrics } from "@/lib/dashboard/metrics";
import { ProgressRing, Donut, HBars, StatTile, Legend } from "./charts";

const REFRESH_MS = 45000;

const CAT_COLORS: Record<string, { donut: string; bar: string }> = {
  entitlements: { donut: "text-teal-500", bar: "bg-teal-500" },
  health: { donut: "text-rose-500", bar: "bg-rose-500" },
  maternal: { donut: "text-violet-500", bar: "bg-violet-500" },
  education: { donut: "text-amber-500", bar: "bg-amber-500" },
  early_childhood: { donut: "text-sky-500", bar: "bg-sky-500" },
  youth: { donut: "text-indigo-500", bar: "bg-indigo-500" },
  women: { donut: "text-pink-500", bar: "bg-pink-500" },
};

function Card({
  title,
  action,
  href,
  children,
}: {
  title?: string;
  action?: React.ReactNode;
  /** Makes the whole card a link. */
  href?: string;
  children: React.ReactNode;
}) {
  const body = (
    <>
      {title && (
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-700 dark:text-zinc-200">{title}</h3>
          {action}
        </div>
      )}
      {children}
    </>
  );
  const cls = "rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950";
  return href ? (
    <Link href={href} className={`block transition hover:-translate-y-0.5 hover:shadow-md ${cls}`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** A small two- or three-column count table (label · number · optional second number). */
function CountRows({
  rows,
  cols,
}: {
  rows: { label: string; value: number; extra?: number | string }[];
  cols?: [string, string, string?];
}) {
  return (
    <table className="w-full text-xs">
      {cols && (
        <thead>
          <tr className="text-left text-[11px] text-zinc-400">
            <th className="pb-1.5 font-medium">{cols[0]}</th>
            <th className="pb-1.5 text-right font-medium">{cols[1]}</th>
            {cols[2] && <th className="pb-1.5 text-right font-medium">{cols[2]}</th>}
          </tr>
        </thead>
      )}
      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
        {rows.map((r) => (
          <tr key={r.label}>
            <td className="py-1.5 text-zinc-600 dark:text-zinc-300">{r.label}</td>
            <td className="py-1.5 text-right font-semibold tabular-nums text-zinc-800 dark:text-zinc-100">
              {r.value.toLocaleString("en-IN")}
            </td>
            {cols?.[2] && (
              <td className="py-1.5 text-right tabular-nums text-zinc-500 dark:text-zinc-400">
                {typeof r.extra === "number" ? r.extra.toLocaleString("en-IN") : (r.extra ?? "")}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Skeleton() {
  return (
    <div className="grid animate-pulse grid-cols-2 gap-4 lg:grid-cols-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-28 rounded-2xl bg-zinc-100 dark:bg-zinc-900" />
      ))}
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString("en-IN");

/** Where a case tile or legend row opens: the module page, filters preserved. */
function caseHref(basePath: string | undefined, module: string | undefined, query: string | undefined) {
  // Finance has no case pages: its tiles stay plain numbers.
  if (!basePath) return undefined;
  return `${basePath}/cases/${module || "all"}${query ? `?${query}` : ""}`;
}

/**
 * The programme dashboard on the Director, MIS and Programme Manager home
 * pages. A community picker narrows every figure (and every link) to one
 * community; the choice lives in the URL (?settlement=<code>) so it survives a
 * refresh and can be shared.
 */
export default function ProgrammeDashboard({
  basePath,
  allowedCodes,
  title = "Programme dashboard",
}: {
  basePath?: string;
  /**
   * A Community Mobiliser's own communities. When set, the picker lists only
   * these (no "All communities") and the first one is shown by default; the
   * server enforces the same limit.
   */
  allowedCodes?: string[];
  title?: string;
}) {
  // useSearchParams needs a Suspense boundary on a prerendered page.
  return (
    <Suspense fallback={<Skeleton />}>
      <Dashboard basePath={basePath} allowedCodes={allowedCodes} title={title} />
    </Suspense>
  );
}

const MINE = "mine";

function Dashboard({ basePath, allowedCodes, title }: { basePath?: string; allowedCodes?: string[]; title: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const asked = sp.get("settlement") || "";
  // A mobiliser with more than one community also gets "mine": all of them together (the default).
  const several = !!allowedCodes && allowedCodes.length > 1;
  const settlement = allowedCodes
    ? allowedCodes.includes(asked) || (several && asked === MINE)
      ? asked
      : several
        ? MINE
        : allowedCodes[0] || ""
    : asked;
  const { settlements: allSettlements } = useSettlements(true);
  const settlements = allowedCodes ? allSettlements.filter((s) => allowedCodes.includes(s.code)) : allSettlements;

  // Results are kept with the community they are for, so a change of
  // community shows the loader instead of the previous community's figures.
  const [data, setData] = useState<{ code: string; metrics: DashboardMetrics } | null>(null);
  const [err, setErr] = useState<{ code: string; message: string } | null>(null);
  const [updated, setUpdated] = useState("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const qs = settlement ? `?settlement=${encodeURIComponent(settlement)}` : "";
        const { metrics } = await apiFetch<{ metrics: DashboardMetrics }>(`/api/dashboard/metrics${qs}`);
        if (!alive) return;
        setData({ code: settlement, metrics });
        setErr(null);
        setUpdated(new Date().toLocaleTimeString("en-IN"));
      } catch (e) {
        if (alive) setErr({ code: settlement, message: (e as Error).message });
      }
    };
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [settlement]);

  const chooseSettlement = (code: string) => {
    const p = new URLSearchParams(sp.toString());
    if (code) p.set("settlement", code);
    else p.delete("settlement");
    const qs = p.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const m = data?.code === settlement ? data.metrics : null;
  const error = err?.code === settlement ? err.message : null;
  const communityLabel =
    m?.settlement?.label ||
    (settlement === MINE
      ? settlements.map((s) => s.label).join(" + ")
      : settlements.find((s) => s.code === settlement)?.label || settlement);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-base font-bold text-zinc-800 dark:text-zinc-100">
          {title} · {settlement ? communityLabel : "All communities"}
        </h2>
        {settlement && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Every figure and link below is for {communityLabel} only.
          </p>
        )}
      </div>
      <div className="flex items-center gap-3">
        <select
          aria-label="Community"
          className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-800 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          value={settlement}
          onChange={(e) => chooseSettlement(e.target.value)}
        >
          {!allowedCodes && <option value="">All communities</option>}
          {several && <option value={MINE}>All my communities</option>}
          {settlement && settlement !== MINE && !settlements.some((s) => s.code === settlement) && (
            <option value={settlement}>{communityLabel}</option>
          )}
          {settlements.map((s) => (
            <option key={s.code} value={s.code}>
              {s.label}
              {s.active === false ? " (inactive)" : ""}
            </option>
          ))}
        </select>
        {m && (
          <span className="flex items-center gap-1.5 text-xs text-zinc-400">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-teal-500" />
            live · updated {updated}
          </span>
        )}
      </div>
    </div>
  );

  if (error) {
    return (
      <div className="space-y-4">
        {header}
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          Could not load dashboard metrics: {error}
          {settlement && !allowedCodes && (
            <>
              {" · "}
              <button type="button" className="font-medium underline" onClick={() => chooseSettlement("")}>
                Show all communities
              </button>
            </>
          )}
        </p>
      </div>
    );
  }
  if (!m) {
    return (
      <div className="space-y-4">
        {header}
        <Skeleton />
      </div>
    );
  }

  // Every link carries the community, so the page it opens shows the same number.
  const scope = m.settlement ? `&settlement=${encodeURIComponent(m.settlement.code)}` : "";
  const surveysHref = (flags = "") =>
    basePath ? `${basePath}/surveys?status=complete${flags ? `&${flags}` : ""}${scope}` : undefined;

  const tile = (key: string) => m.tiles.find((t) => t.key === key)!;
  // A plain function (not a component) so it can read `m` and `basePath`.
  const caseTile = (k: string, hint?: string) => {
    const t = tile(k);
    return (
      <StatTile
        key={k}
        label={t.label}
        value={t.value}
        hint={hint ?? t.hint}
        tone={t.value > 0 && t.tone ? t.tone : "normal"}
        href={caseHref(basePath, t.module, t.query)}
      />
    );
  };

  const donutData = m.needsByCategory
    .filter((c) => c.value > 0)
    .map((c) => ({
      label: c.label,
      value: c.value,
      className: CAT_COLORS[c.key]?.donut || "text-zinc-400",
    }));
  const legendData = m.needsByCategory.map((c) => ({
    label: c.label,
    value: c.value,
    className: CAT_COLORS[c.key]?.bar || "bg-zinc-400",
    href: caseHref(basePath, c.module, c.query),
  }));
  const settlementBars = m.bySettlement.slice(0, 12).map((s) => ({
    label: s.label,
    value: s.value,
    className: "bg-teal-500",
    href: basePath ? `${basePath}/surveys?status=complete&settlement=${encodeURIComponent(s.code)}` : undefined,
  }));
  // One community: who surveyed it, instead of a single settlement bar.
  const mobiliserBars = m.byMobiliser.slice(0, 12).map((x) => ({
    label: x.name,
    value: x.value,
    className: "bg-teal-500",
  }));

  const hs = m.householdsSurveyed;
  const sharePct = hs.allCommunities ? Math.round((hs.count / hs.allCommunities) * 100) : 0;
  const f = m.family;
  const bc = m.birthCertificates;
  const kids = bc.children0_12ByHousehold;

  return (
    <div className="space-y-4">
      {header}

      {/* Hero: survey progress + headline tiles */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card href={surveysHref()}>
          <div className="flex items-center gap-5">
            {m.settlement ? (
              <ProgressRing value={hs.count} max={hs.allCommunities}>
                <span className="text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-50">{sharePct}%</span>
                <span className="text-[11px] text-zinc-400">of all surveyed</span>
              </ProgressRing>
            ) : (
              <ProgressRing value={hs.count} max={hs.target}>
                <span className="text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
                  {hs.percent}%
                </span>
                <span className="text-[11px] text-zinc-400">of target</span>
              </ProgressRing>
            )}
            <div>
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {m.settlement ? `Households surveyed in ${m.settlement.label}` : "Households surveyed"}
              </p>
              <p className="mt-0.5 text-3xl font-bold tabular-nums text-zinc-900 dark:text-zinc-50">
                {fmt(hs.count)}
              </p>
              <p className="text-xs text-zinc-400">
                {m.settlement
                  ? `Of ${fmt(hs.allCommunities)} across all communities`
                  : `Target ${fmt(hs.target)}`}
                {` · by ${m.mobilisers} mobiliser${m.mobilisers === 1 ? "" : "s"}`}
                {hs.incomplete > 0 && ` · ${hs.incomplete} more still being filled in`}
              </p>
              {basePath && (
                <p className="mt-1 text-[11px] font-medium text-teal-600 dark:text-teal-400">View surveys →</p>
              )}
            </div>
          </div>
        </Card>
        <div className="grid grid-cols-2 gap-4 lg:col-span-2">
          {caseTile("open", `${fmt(m.householdsFollowup)} households`)}
          {caseTile("urgent")}
          {caseTile("overdue")}
          {caseTile("review")}
        </div>
      </div>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Open cases by thematic area">
          {donutData.length > 0 ? (
            <div className="flex items-center gap-6">
              <Donut data={donutData} />
              <div className="flex-1">
                <Legend items={legendData} />
              </div>
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-zinc-400">No active cases yet.</p>
          )}
        </Card>
        {m.settlement ? (
          <Card
            title={`Surveys in ${m.settlement.label} by mobiliser`}
            href={surveysHref()}
            action={
              basePath ? (
                <span className="text-[11px] font-medium text-teal-600 dark:text-teal-400">View surveys →</span>
              ) : undefined
            }
          >
            {mobiliserBars.length > 0 ? (
              <HBars data={mobiliserBars} />
            ) : (
              <p className="py-8 text-center text-sm text-zinc-400">No surveys recorded yet.</p>
            )}
          </Card>
        ) : (
          <Card title="Surveys by settlement">
            {settlementBars.length > 0 ? (
              <HBars data={settlementBars} />
            ) : (
              <p className="py-8 text-center text-sm text-zinc-400">No surveys recorded yet.</p>
            )}
          </Card>
        )}
      </div>

      {/* Children and mothers — each group separate, each opens its own report */}
      <div>
        <h3 className="mb-2 text-sm font-semibold text-zinc-700 dark:text-zinc-200">
          Children and mothers
        </h3>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {caseTile("out_of_school", "Never enrolled or not attending")}
          {caseTile("dropout", "Enrolled earlier, then left")}
          {caseTile("pregnant", "Currently pregnant")}
          {caseTile("newborn_mother", "Delivered in the last 6 months")}
        </div>
        {m.maternalUnclassified > 0 && basePath && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
            {fmt(m.maternalUnclassified)} open maternal case
            {m.maternalUnclassified === 1 ? " is" : "s are"} not yet sorted into pregnant / newborn.{" "}
            <Link
              href={caseHref(basePath, "maternal", `status=open&segment=maternal_unspecified${scope}`)!}
              className="font-medium underline"
            >
              View them
            </Link>
            {" · "}
            <Link href={`${basePath}/cases`} className="font-medium underline">
              Use “Generate from surveys” to classify them
            </Link>
          </p>
        )}
      </div>

      {/* Remaining metric tiles */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {caseTile("pending_docs")}
        <StatTile
          label="Persons with disabilities"
          value={m.pwd.total}
          hint={`${m.pwd.children} children · ${m.pwd.adults} adults · in ${m.pwd.households} households`}
          href={surveysHref("pwd=1")}
        />
        <StatTile
          label="Escalated to Director"
          value={m.directorIntervention}
          tone={m.directorIntervention > 0 ? "alert" : "normal"}
          hint="Surveys flagged for the Director"
          href={surveysHref("escalated=1")}
        />
      </div>

      {/* Family member details — everyone on the member lists of complete surveys */}
      <div>
        <h3 className="mb-2 text-sm font-semibold text-zinc-700 dark:text-zinc-200">Family member details</h3>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
          <StatTile
            label="Family members surveyed"
            value={f.total}
            hint={`In ${fmt(f.households)} households`}
            href={surveysHref()}
          />
          <StatTile
            label="Average household size"
            value={f.averageHouseholdSize.toLocaleString("en-IN", { maximumFractionDigits: 1 })}
            hint="Members per household with members listed"
            href={surveysHref()}
          />
          <StatTile
            label="Members with a disability"
            value={f.disability.total}
            hint={`${f.disability.withCertificate} with certificate · ${f.disability.withoutCertificate} without`}
            href={surveysHref("pwd=1")}
          />
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card title="Members by gender">
            <HBars
              data={[
                { label: "Female", value: f.gender.female, className: "bg-pink-500" },
                { label: "Male", value: f.gender.male, className: "bg-sky-500" },
                { label: "Other", value: f.gender.other, className: "bg-violet-500" },
                ...(f.gender.notRecorded > 0
                  ? [{ label: "Not recorded", value: f.gender.notRecorded, className: "bg-zinc-400" }]
                  : []),
              ]}
            />
          </Card>
          <Card title="Members by age (years)">
            <HBars
              data={[
                { label: "0–3", value: f.age.a0_3, className: "bg-sky-500" },
                { label: "4–12", value: f.age.a4_12, className: "bg-amber-500" },
                { label: "13–24", value: f.age.a13_24, className: "bg-indigo-500" },
                { label: "25–59", value: f.age.a25_59, className: "bg-teal-500" },
                { label: "60+", value: f.age.a60_plus, className: "bg-rose-500" },
                ...(f.age.unknown > 0
                  ? [{ label: "Age not recorded", value: f.age.unknown, className: "bg-zinc-400" }]
                  : []),
              ]}
            />
            <p className="mt-3 text-[11px] text-zinc-400">
              Women aged 15–49: {fmt(f.women15_49)}. Ages are whole years from the member list (babies under
              one count as 0).
            </p>
          </Card>
        </div>
      </div>

      {/* Birth certificates — the household answer, and per child only where it was asked */}
      <div>
        <h3 className="mb-2 text-sm font-semibold text-zinc-700 dark:text-zinc-200">Birth certificates</h3>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatTile
            label="Households where all children have a birth certificate"
            value={bc.households.all}
            tone={bc.households.all > 0 ? "good" : "normal"}
            hint={`${fmt(kids.all)} children aged 0–12 live in them`}
          />
          <StatTile
            label="Households where only some children have one"
            value={bc.households.some}
            tone={bc.households.some > 0 ? "warn" : "normal"}
            hint={`${fmt(kids.some)} children aged 0–12 live in them`}
          />
          <StatTile
            label="Households where no child has one"
            value={bc.households.none}
            tone={bc.households.none > 0 ? "alert" : "normal"}
            hint={`${fmt(kids.none)} children aged 0–12 live in them`}
          />
          {caseTile("birth_certificate", "Entitlements · households with some or none")}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card title="Household answer: do the children have birth certificates?">
            <CountRows
              cols={["Answer", "Households", "Children 0–12"]}
              rows={[
                { label: "All have one", value: bc.households.all, extra: kids.all },
                { label: "Some have one", value: bc.households.some, extra: kids.some },
                { label: "None has one", value: bc.households.none, extra: kids.none },
                { label: "No children", value: bc.households.no_children, extra: "—" },
                { label: "Don't know", value: bc.households.dont_know, extra: "" },
                { label: "Not answered", value: bc.households.not_asked, extra: "" },
              ]}
            />
            <p className="mt-3 text-[11px] text-zinc-400">
              One answer per household — it does not say which children have a certificate. Many surveys,
              including households with children 0–12, have no answer recorded, so read these as a sample.
            </p>
          </Card>
          <Card title="Per child, where recorded">
            <p className="mb-2 text-xs text-zinc-500 dark:text-zinc-400">
              Member list (ages 0–18): recorded for {fmt(bc.perChild.recorded)} of{" "}
              {fmt(bc.perChild.children0_18)} children
            </p>
            <CountRows
              rows={[
                { label: "Has a birth certificate", value: bc.perChild.yes },
                { label: "No birth certificate", value: bc.perChild.no },
                { label: "Applied", value: bc.perChild.applied },
                { label: "Don't know", value: bc.perChild.dont_know },
              ]}
            />
            <p className="mb-2 mt-4 text-xs text-zinc-500 dark:text-zinc-400">
              Older 0–3 child section: recorded for {fmt(bc.legacy0_3.recorded)} children
            </p>
            <CountRows
              rows={[
                { label: "Has a birth certificate", value: bc.legacy0_3.yes },
                { label: "No birth certificate", value: bc.legacy0_3.no },
                { label: "Applied", value: bc.legacy0_3.applied },
                { label: "Don't know", value: bc.legacy0_3.dont_know },
              ]}
            />
            <p className="mt-3 text-[11px] text-zinc-400">
              Per-child figures exist only where the per-child question was answered. The 0–3 section and the
              member list can describe the same child, so the two are not added together.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
