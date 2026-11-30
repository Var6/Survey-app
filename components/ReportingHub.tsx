"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, formatDate } from "@/lib/client";
import { useSettlements } from "@/lib/useSettlements";
import WeeklyReviewClient from "./WeeklyReviewClient";
import MonthlyReviewClient from "./MonthlyReviewClient";
import ReportDetail from "./ReportDetail";
import { Icon, IconName } from "./icons";
import type { Role as UserRole } from "@/lib/models";

interface DailyReport {
  id: string;
  mobiliserId: string;
  mobiliserName: string | null;
  periodDate: string;
  data: Record<string, unknown>;
  notes: string | null;
}

type Role = "cm" | "pm" | "mis";
type RType = "daily" | "weekly" | "monthly";

const ROLE_LABEL: Record<Role, string> = {
  cm: "Community Mobiliser",
  pm: "Programme Manager",
  mis: "Supervisor / MIS",
};
const RTYPE_LABEL: Record<RType, string> = {
  daily: "Daily field reports",
  weekly: "Weekly reports",
  monthly: "Monthly reports",
};

// Weekly reports have no on-screen filters the hub can see, so this is all of them.

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function dateKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export default function ReportingHub({
  canReview = true,
  canDelete = canReview,
  printBase = "/director",
  canManage = false,
  viewerRole,
  viewerId,
}: {
  /** Area prefix for the print route, e.g. "/mis". */
  printBase?: string;
  /** false = read-only viewer (MIS): reports are visible, approval is not. */
  canReview?: boolean;
  /**
   * Show Delete on daily and monthly reports. Both delete routes are
   * Director-only; defaults to canReview, which only the Director's hub sets.
   */
  canDelete?: boolean;
  /**
   * MIS and Director: on a monthly report, "Edit report" and "Change month of
   * work" (MonthlyReviewClient checks lib/monthly/access.ts per report).
   */
  canManage?: boolean;
  /** The signed-in user, from the server page — the monthly view needs it to
   *  tell an office correction from the viewer's own report. */
  viewerRole?: UserRole;
  viewerId?: string;
} = {}) {
  const [role, setRole] = useState<Role | null>(null);
  const [type, setType] = useState<RType | null>(null);

  const crumb = (label: string, onClick?: () => void, last = false) => (
    <button
      onClick={onClick}
      disabled={last || !onClick}
      className={`${last ? "font-semibold text-zinc-800 dark:text-zinc-100" : "text-teal-600 hover:underline dark:text-teal-400"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-5">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        {crumb(
          "Reports",
          () => {
            setRole(null);
            setType(null);
          },
          !role
        )}
        {role && (
          <>
            <span className="text-zinc-300">/</span>
            {crumb(ROLE_LABEL[role], () => setType(null), !type)}
          </>
        )}
        {role && type && (
          <>
            <span className="text-zinc-300">/</span>
            {crumb(RTYPE_LABEL[type], undefined, true)}
          </>
        )}
      </div>

      {/* Level 1: roles */}
      {!role && (
        <div className="grid gap-4 sm:grid-cols-2">
          <RoleCard
            icon="users"
            title="Community Mobiliser"
            desc="Daily field reports — browse by calendar date"
            onClick={() => setRole("cm")}
          />
          <RoleCard
            icon="report"
            title="Programme Manager"
            desc="Weekly and monthly accountability reports"
            onClick={() => setRole("pm")}
          />
          <RoleCard
            icon="grid"
            title="Supervisor / MIS"
            desc="Monthly data, quality and evidence reports"
            onClick={() => setRole("mis")}
          />
        </div>
      )}

      {/* Level 2: report types for the role */}
      {role && !type && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(role === "cm"
            ? (["daily", "monthly"] as RType[])
            : role === "mis"
            ? (["monthly"] as RType[])
            : (["daily", "weekly", "monthly"] as RType[])
          ).map((t) => (
            <RoleCard
              key={t}
              icon={t === "daily" ? "calendar" : "report"}
              title={RTYPE_LABEL[t]}
              desc={
                t === "daily"
                  ? "Open a calendar and click a date to read that day's reports"
                  : t === "weekly"
                  ? canReview
                    ? "Review & approve weekly reports"
                    : "Read the weekly reports"
                  : canReview
                  ? "Review & approve monthly reports"
                  : canManage
                  ? "Read, correct or change the month of monthly reports"
                  : "Read the monthly reports"
              }
              onClick={() => setType(t)}
            />
          ))}
        </div>
      )}

      {/* Level 3: the report view. Each view renders its own Excel / PDF links
          next to its filters, so every download is the set on screen. */}
      {type === "weekly" && <WeeklyReviewClient readOnly={!canReview} />}
      {type === "monthly" && (
        <MonthlyReviewClient
          readOnly={!canReview}
          canDelete={canDelete}
          canManage={canManage}
          viewerRole={viewerRole}
          viewerId={viewerId}
          printBase={printBase}
          // The one bulk PDF: every report matching the filter, one per page.
          // MonthlyReviewClient appends the filters on screen.
          bulkPdfHref={`${printBase}/monthly-print`}
          authorRole={role === "pm" ? "programme_manager" : role ?? undefined}
        />
      )}
      {type === "daily" && (role === "cm" || role === "pm") && (
        <DailyCalendar role={role} canDelete={canDelete} />
      )}
    </div>
  );
}

function RoleCard({
  icon,
  title,
  desc,
  onClick,
}: {
  icon: IconName;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  const IconCmp = Icon[icon];
  return (
    <button
      onClick={onClick}
      className="group flex items-start gap-3 rounded-2xl border border-zinc-200 bg-white p-5 text-left transition hover:border-teal-400 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-teal-600"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/40 dark:text-teal-400">
        <IconCmp width={22} height={22} />
      </span>
      <div>
        <p className="font-semibold text-zinc-900 dark:text-zinc-50">{title}</p>
        <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">{desc}</p>
      </div>
    </button>
  );
}

function DailyCalendar({ role, canDelete }: { role: Role; canDelete: boolean }) {
  const [reports, setReports] = useState<DailyReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const now = new Date();
  const [cursor, setCursor] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const [selDate, setSelDate] = useState<string | null>(null);
  const [selReport, setSelReport] = useState<string | null>(null);
  // CM reports can be narrowed to one CM and one community.
  const isCm = role === "cm";
  const [cm, setCm] = useState("");
  // Name of a CM picked from the chips who is not in the active list (inactive
  // or removed), so the dropdown can still say who is being shown.
  const [cmName, setCmName] = useState("");
  const [settlement, setSettlement] = useState("");
  const [cms, setCms] = useState<{ id: string; name: string; code: string | null }[]>([]);
  const { settlements } = useSettlements(true);
  useEffect(() => {
    if (isCm) apiFetch<{ cms: { id: string; name: string; code: string | null }[] }>("/api/cms").then((r) => setCms(r.cms)).catch(() => {});
  }, [isCm]);

  const y = cursor.getFullYear();
  const mo = cursor.getMonth();
  const daysInMonth = new Date(y, mo + 1, 0).getDate();
  const cellKey = (day: number) =>
    `${y}-${String(mo + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  // Only the month on screen is fetched; the Excel link carries the same query.
  const filterQuery =
    `role=${role}&from=${cellKey(1)}&to=${cellKey(daysInMonth)}` +
    (isCm && cm ? `&cm=${encodeURIComponent(cm)}` : "") +
    (isCm && settlement ? `&settlement=${encodeURIComponent(settlement)}` : "");

  // A slower, older answer (e.g. after clicking › twice) must not replace the month now shown.
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const r = await apiFetch<{ reports: DailyReport[] }>(
        `/api/reports?period=daily&${filterQuery}`
      );
      if (n !== seq.current) return;
      setReports(r.reports);
      setErr(null);
    } catch (e) {
      if (n === seq.current) setErr((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [filterQuery]);
  useEffect(() => {
    load();
  }, [load]);

  // A new month or filter starts with nothing selected.
  const resetSel = () => {
    setSelDate(null);
    setSelReport(null);
  };
  const goMonth = (d: Date) => {
    setCursor(d);
    resetSel();
  };

  const byDate = useMemo(() => {
    const m: Record<string, DailyReport[]> = {};
    for (const r of reports) {
      const k = dateKey(r.periodDate);
      (m[k] = m[k] || []).push(r);
    }
    return m;
  }, [reports]);

  const startDow = (new Date(y, mo, 1).getDay() + 6) % 7; // Monday=0
  const cells: (number | null)[] = [
    ...Array(startDow).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  // Days each CM reported this month — a quick read on who is filing.
  const daysByCm = useMemo(() => {
    const m = new Map<string, { id: string; name: string; days: Set<string> }>();
    for (const r of reports) {
      const e = m.get(r.mobiliserId) ?? { id: r.mobiliserId, name: r.mobiliserName || "Mobiliser", days: new Set<string>() };
      e.days.add(dateKey(r.periodDate));
      m.set(r.mobiliserId, e);
    }
    return [...m.values()].sort((a, b) => b.days.size - a.days.size);
  }, [reports]);

  const dayReports = selDate ? byDate[selDate] || [] : [];
  const openDate = (key: string) => {
    setSelDate(key);
    const list = byDate[key] || [];
    // Auto-open when a single mobiliser reported that day.
    setSelReport(list.length === 1 ? list[0].id : null);
  };
  const active = dayReports.find((r) => r.id === selReport) || null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        {isCm && (
          <>
            <label className="text-xs text-zinc-500">
              CM name
              <select
                className="mt-0.5 block rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                value={cm}
                onChange={(e) => {
                  setCm(e.target.value);
                  resetSel();
                }}
              >
                <option value="">All CMs</option>
                {cm && !cms.some((c) => c.id === cm) && (
                  <option value={cm}>{cmName || "Selected mobiliser"} (inactive)</option>
                )}
                {cms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.code ? ` (${c.code})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-zinc-500">
              Community
              <select
                className="mt-0.5 block rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                value={settlement}
                onChange={(e) => {
                  setSettlement(e.target.value);
                  resetSel();
                }}
              >
                <option value="">All communities</option>
                {settlements.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {(cm || settlement) && (
              <button
                onClick={() => {
                  setCm("");
                  setSettlement("");
                  resetSel();
                }}
                className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                Clear filters
              </button>
            )}
          </>
        )}
        <span className="ml-auto flex items-center gap-2">
          <span className="text-xs text-zinc-500">
            {loading ? "Loading…" : `${reports.length} report${reports.length === 1 ? "" : "s"} in ${MONTHS[mo]} ${y}`}
          </span>
          <a
            href={`/api/reports/export?${filterQuery}`}
            className="rounded-lg border border-teal-600 px-3 py-1.5 text-sm font-semibold text-teal-700 transition hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/30"
          >
            ⬇ Download Excel ({MONTHS[mo]} {y})
          </a>
        </span>
      </div>

      {isCm && !cm && daysByCm.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {daysByCm.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setCm(c.id);
                setCmName(c.name);
                resetSel();
              }}
              title="Show only this CM"
              className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {c.name} <span className="opacity-60">{c.days.size} day{c.days.size === 1 ? "" : "s"}</span>
            </button>
          ))}
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[320px_1fr]">
        {/* Compact calendar (left) */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="mb-2 flex items-center justify-between">
            <button
              onClick={() => goMonth(new Date(y, mo - 1, 1))}
              className="rounded-lg px-2 py-0.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              aria-label="Previous month"
            >
              ‹
            </button>
            <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
              {MONTHS[mo]} {y}
            </p>
            <button
              onClick={() => goMonth(new Date(y, mo + 1, 1))}
              className="rounded-lg px-2 py-0.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              aria-label="Next month"
            >
              ›
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((w) => (
              <div key={w} className="pb-0.5 text-[10px] font-medium text-zinc-400">
                {w.slice(0, 2)}
              </div>
            ))}
            {cells.map((day, i) => {
              if (day === null) return <div key={i} />;
              const key = cellKey(day);
              const count = byDate[key]?.length || 0;
              const isSel = selDate === key;
              const isToday = key === dateKey(now.toISOString());
              return (
                <button
                  key={i}
                  onClick={() => count > 0 && openDate(key)}
                  disabled={count === 0}
                  title={count > 0 ? `${count} report${count > 1 ? "s" : ""}` : undefined}
                  className={`relative flex h-8 items-center justify-center rounded-md text-xs transition ${
                    isSel
                      ? "bg-teal-600 font-bold text-white"
                      : count > 0
                      ? "bg-teal-50 font-semibold text-teal-800 hover:bg-teal-100 dark:bg-teal-950/40 dark:text-teal-300 dark:hover:bg-teal-950/70"
                      : "text-zinc-400"
                  } ${isToday && !isSel ? "ring-1 ring-zinc-300 dark:ring-zinc-700" : ""}`}
                >
                  {day}
                  {count > 0 && !isSel && (
                    <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-teal-500" />
                  )}
                </button>
              );
            })}
          </div>
          {loading && <p className="mt-2 text-xs text-zinc-400">Loading reports…</p>}
          {!loading && !err && reports.length === 0 && (
            <p className="mt-2 text-xs text-zinc-400">No daily reports match for this month.</p>
          )}
          {err && <p className="mt-2 text-xs text-red-600">{err}</p>}
        </div>

        {/* Right panel: who reported that day → their report */}
        <div className="space-y-3">
          {!selDate ? (
            <p className="rounded-2xl border border-dashed border-zinc-300 py-14 text-center text-sm text-zinc-400 dark:border-zinc-700">
              Pick a highlighted date to see who reported that day.
            </p>
          ) : (
            <>
              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                {formatDate(selDate)} · {dayReports.length} report
                {dayReports.length === 1 ? "" : "s"}
              </h3>
              <div className="flex flex-wrap gap-2">
                {dayReports.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => setSelReport(r.id)}
                    className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
                      selReport === r.id
                        ? "bg-teal-600 text-white"
                        : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {r.mobiliserName || "Mobiliser"}
                  </button>
                ))}
              </div>
              {active ? (
                <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="font-semibold text-zinc-900 dark:text-zinc-50">
                      {active.mobiliserName || "Mobiliser"}
                    </p>
                    {canDelete && (
                      <button
                        className="rounded px-1.5 py-0.5 text-xs font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                        onClick={async () => {
                          if (!window.confirm("Delete this daily report permanently?")) return;
                          try {
                            await apiFetch(`/api/reports/${active.id}`, { method: "DELETE" });
                            setSelReport(null);
                            await load();
                          } catch (e) {
                            setErr((e as Error).message);
                          }
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                  <ReportDetail data={active.data} />
                  {active.notes && (
                    <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">{active.notes}</p>
                  )}
                </div>
              ) : (
                dayReports.length > 1 && (
                  <p className="text-sm text-zinc-400">
                    Click a name above to open their report.
                  </p>
                )
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
