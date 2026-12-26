"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/client";
import { labelText, type Field } from "@/lib/questionnaire";
import { filesAnswer, variantForAuthorRole } from "@/lib/monthly/variants";
import { isFileableMonth, monthKey, monthLabel } from "@/lib/monthly/month";
import { canChangeMonth, canOfficeEdit } from "@/lib/monthly/access";
import { istDateTimeLabel, istParts } from "@/lib/time";
import type { Role, WeeklyStatus } from "@/lib/models";
import type { SettlementStatus } from "@/lib/models";
import { Card, Empty, inputClass, labelClass, btnPrimary, btnGhost } from "@/components/ui";
import WeeklyDashboard from "@/components/WeeklyDashboard";
import MonthlyReportForm from "@/components/MonthlyReportForm";
import MonthlyChangeMonth from "@/components/MonthlyChangeMonth";
import SettlementControl from "@/components/SettlementControl";
import CaseStatsTable from "@/components/CaseStatsTable";
import { EvidenceView } from "@/components/EvidenceField";

interface Report {
  id: string;
  reportId: string;
  programmeManagerId: string;
  pmName: string | null;
  monthStart: string;
  monthEnd: string;
  status: string;
  dashboard: Record<string, unknown> | null;
  settlements: SettlementStatus[];
  data: Record<string, unknown>;
  certification: Record<string, boolean | string>;
  directorComments: string | null;
  authorRole?: Role;
  late?: boolean;
  /** ISO string; sent back with an office change so two saves never cross. */
  updatedAt?: string;
  lastEditedAt?: string | null;
  lastEditedByName?: string | null;
  lastEditedByRole?: Role | null;
  editCount?: number;
  history?: HistoryEntry[];
}

/** One office change to a report (lib/serialize.ts publicMonthlyReport). */
interface HistoryEntry {
  at: string;
  by: string;
  role: Role | string;
  action: "edited" | "month_changed";
  note?: string | null;
  /** Question keys changed — never the answers themselves. */
  fields?: string[];
}

const ROLE_NAME: Record<string, string> = {
  director: "Director",
  mis: "MIS",
  programme_manager: "Programme Manager",
  cm: "CM",
  accountant: "Accountant",
};

function optLabel(field: Field, code: string) {
  const op = field.options?.find((o) => o.code === code);
  return op ? op.hi || op.en : code;
}
function display(field: Field, val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  if (field.type === "select") return optLabel(field, String(val));
  return String(val);
}

const STATUS_CLS: Record<string, string> = {
  submitted: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  returned: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  approved: "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300",
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

/** Server-side status values (lib/monthly/query.ts). "filed" = everything past draft. */
const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "submitted", label: "Submitted (to review)" },
  { value: "approved", label: "Approved" },
  { value: "returned", label: "Returned" },
  { value: "filed", label: "All filed" },
  { value: "draft", label: "Draft (not yet submitted)" },
];

/** The month a report covers, read in UTC so an IST browser never shows the next month. */
const reportMonth = (monthStart: string) => monthLabel(monthKey(new Date(monthStart)));

/** "Work of October 2026" — a report is named for the month of work, not the month it was filed. */
const workOf = (monthStart: string) => `Work of ${reportMonth(monthStart)}`;

/** The last two years of months, newest first — the filter can look at any month, filed or not. */
function filterMonths(n = 24): string[] {
  // India calendar on both the server render and the browser, so the two
  // lists match around midnight at a month change.
  const { year, month } = istParts();
  const d = new Date(Date.UTC(year, month - 1, 1));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(monthKey(d));
    d.setUTCMonth(d.getUTCMonth() - 1);
  }
  return out;
}

/** Add a filter query to a link that may already carry one (e.g. "?scope=review"). */
function withQuery(href: string, qs: string): string {
  const [path, existing = ""] = href.split("?");
  const p = new URLSearchParams(existing);
  new URLSearchParams(qs).forEach((v, k) => p.set(k, v));
  const out = p.toString();
  return out ? `${path}?${out}` : path;
}

export default function MonthlyReviewClient({
  scope,
  readOnly = false,
  printBase = "/director",
  authorRole,
  bulkPdfHref,
  canDelete = false,
  canManage = false,
  viewerRole,
  viewerId,
}: {
  /**
   * MIS and Director: correct a filed report and change its month of work.
   * Each button still checks lib/monthly/access.ts for the report on screen
   * (nobody corrects their own report this way); the server checks again.
   */
  canManage?: boolean;
  /** The signed-in user's role and id, from the server page — never guessed here. */
  viewerRole?: Role;
  viewerId?: string;
  /** Show only the reports written by this role. */
  authorRole?: string;
  /** Show Delete on each report. The delete route is Director-only. */
  canDelete?: boolean;
  /**
   * Where the "Download PDF" for the whole filtered list goes. Rendered here —
   * and only while the list is showing — so a page never carries two PDF
   * buttons (an opened report has its own single-report PDF instead).
   */
  bulkPdfHref?: string;
  /** Area prefix for the print route, e.g. "/mis". */
  printBase?: string;
  /** Viewers who may read but not approve/return (e.g. MIS). */
  readOnly?: boolean;
  /** "review" lists the CM + MIS monthlies a Programme Manager approves;
   *  omitted lists the Programme Manager monthlies the Director approves. */
  scope?: "review";
} = {}) {
  const [rows, setRows] = useState<Report[]>([]);
  // Reviewers start on what waits for them; MIS/Director correcting reports
  // start on everything filed (the reports needing a fix are often approved).
  const defaultStatus = canManage ? "filed" : "submitted";
  const [status, setStatus] = useState(defaultStatus);
  const [cm, setCm] = useState("");
  const [month, setMonth] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [late, setLate] = useState(false);
  // Review scope lists CM and MIS reports together; this narrows to one.
  const [writer, setWriter] = useState("");
  const [cms, setCms] = useState<{ id: string; name: string; code: string | null }[]>([]);
  const [loading, setLoading] = useState(true);
  const [sel, setSel] = useState<Report | null>(null);
  const [comments, setComments] = useState("");
  const [err, setErr] = useState<string | null>(null);
  // Office correction of the open report (MonthlyReportForm in office mode).
  const [editing, setEditing] = useState(false);

  // Lists that hold Community Mobiliser reports get the "CM name" filter.
  const hasCmReports = authorRole === "cm" || (scope === "review" && writer !== "mis");
  useEffect(() => {
    if (!hasCmReports || cms.length) return;
    apiFetch<{ cms: { id: string; name: string; code: string | null }[] }>("/api/cms")
      .then((r) => setCms(r.cms))
      .catch(() => {});
  }, [hasCmReports, cms.length]);
  const months = useMemo(() => filterMonths(), []);

  // Every filter goes to the server, and the PDF and Excel links carry this
  // exact string — so the list, the PDF and the Excel are the same reports.
  const filterQuery = useCallback(() => {
    const p = new URLSearchParams();
    if (scope) p.set("scope", scope);
    const role = authorRole || writer;
    if (role) p.set("authorRole", role);
    if (status) p.set("status", status);
    if (cm && hasCmReports) p.set("cm", cm);
    if (month) p.set("month", month);
    else {
      if (from) p.set("from", from);
      if (to) p.set("to", to);
    }
    if (late) p.set("late", "1");
    return p.toString();
  }, [scope, authorRole, writer, status, cm, hasCmReports, month, from, to, late]);

  // A slower, older answer must never replace the list for the filters now shown.
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const { reports } = await apiFetch<{ reports: Report[] }>(`/api/monthly?${filterQuery()}`);
      if (n !== seq.current) return;
      setRows(reports);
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

  async function open(id: string) {
    setErr(null);
    setComments("");
    setEditing(false);
    try {
      const { report } = await apiFetch<{ report: Report }>(`/api/monthly/${id}`);
      setSel(report);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function review(action: "approve" | "return") {
    if (!sel) return;
    try {
      await apiFetch(`/api/monthly/${sel.id}/review`, {
        method: "POST",
        body: JSON.stringify({ action, comments }),
      });
      setSel(null);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (sel && editing) {
    return (
      <MonthlyReportForm
        mode="office"
        reportDocId={sel.id}
        onCancel={() => setEditing(false)}
        onSaved={async (r) => {
          await open(r.id);
          await load();
        }}
      />
    );
  }

  if (sel) {
    const selVariant = variantForAuthorRole(sel.authorRole);
    const caseStats = (sel.dashboard as { caseStats?: unknown } | null)?.caseStats as
      | { module: string; title: string; newCases: number; completed: number; open: number; overdue: number }[]
      | undefined;
    const isOwner = !!viewerId && sel.programmeManagerId === viewerId;
    const mayEdit =
      canManage && !!viewerRole && canOfficeEdit(viewerRole, sel.authorRole, isOwner, sel.status as WeeklyStatus);
    const mayMove = canManage && !!viewerRole && canChangeMonth(viewerRole, sel.authorRole, isOwner);
    const fieldLabel = (key: string) => {
      for (const section of selVariant.sections) {
        const f = section.items.find((it) => (it as Field).name === key) as Field | undefined;
        if (f) return labelText(f.label);
      }
      return key === "settlements" ? "Settlement control" : key;
    };
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button className={btnGhost} onClick={() => setSel(null)}>
            ← Back to list
          </button>
          <a
            href={`${printBase}/monthly-print?id=${sel.id}`}
            className="rounded-lg border border-teal-600 bg-teal-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-teal-700"
          >
            ⬇ PDF
          </a>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <p className="font-bold text-zinc-900 dark:text-zinc-50">
              {workOf(sel.monthStart)} · {sel.pmName || "—"}
            </p>
            <p className="text-xs text-zinc-500">
              {sel.reportId}
              {sel.late ? " · filed late" : ""}
            </p>
          </div>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_CLS[sel.status]}`}>
            {sel.status}
          </span>
        </div>

        {(sel.history || []).length > 0 && (
          <ul className="space-y-0.5 rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">
            {(sel.history || []).map((h, i) => (
              <li key={i}>
                <span className="text-zinc-400">{istDateTimeLabel(h.at)}</span>
                {" · "}
                <span className="font-medium">
                  {h.action === "month_changed" ? "Month of work changed" : "Corrected"}
                </span>{" "}
                by {h.by} ({ROLE_NAME[h.role] ?? h.role})
                {h.note ? ` — ${h.note}` : ""}
                {h.fields && h.fields.length > 0 && (
                  <span className="text-zinc-400"> · changed: {h.fields.map(fieldLabel).join(", ")}</span>
                )}
              </li>
            ))}
          </ul>
        )}

        {(mayEdit || mayMove) && (
          <div className="flex flex-wrap items-start gap-2">
            {mayEdit && (
              <button className={btnPrimary} onClick={() => setEditing(true)}>
                Edit report
              </button>
            )}
            {mayMove && (
              <div className="min-w-0 flex-1">
                <MonthlyChangeMonth
                  key={`${sel.id}-${sel.updatedAt ?? ""}`}
                  report={sel}
                  onChanged={async (r) => {
                    await open(r.id);
                    await load();
                  }}
                />
              </div>
            )}
          </div>
        )}
        {err && !(!readOnly && sel.status === "submitted") && <p className="text-sm text-red-600">{err}</p>}

        {/* @ts-expect-error loose dashboard shape */}
        <WeeklyDashboard dashboard={sel.dashboard} periodLabel={`in ${reportMonth(sel.monthStart)}`} scope={sel.authorRole === "cm" ? "cm" : "programme"} ownerName={sel.pmName || "This mobiliser"} />
        {caseStats && <CaseStatsTable rows={caseStats} />}

        {selVariant.hasSettlementControl && (
          <div>
            <h3 className="mb-2 text-sm font-bold text-zinc-900 dark:text-zinc-50">Settlement control</h3>
            <SettlementControl value={sel.settlements} readOnly />
          </div>
        )}

        {selVariant.sections.map((section) => {
          const items = section.items
            .map((f) => {
              const field = f as Field;
              const v = display(field, sel.data[field.name]);
              const files = filesAnswer(sel.data, field);
              return v || files.length ? { label: labelText(field.label), value: v, files } : null;
            })
            .filter(Boolean) as { label: string; value: string | null; files: { key: string; url: string; name: string }[] }[];
          if (!items.length) return null;
          return (
            <Card key={section.id}>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                {labelText(section.title)}
              </p>
              <dl className="space-y-1">
                {items.map((r) => (
                  <div key={r.label} className="text-sm">
                    <dt className="text-zinc-500">{r.label}</dt>
                    {r.value && (
                      <dd className="whitespace-pre-wrap font-medium text-zinc-800 dark:text-zinc-200">
                        {r.value}
                      </dd>
                    )}
                    {r.files.length > 0 && (
                      <dd className="mt-1">
                        <EvidenceView label="Uploaded files" files={r.files} links={[]} />
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            </Card>
          );
        })}

        <Card>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">Certification</p>
          {selVariant.certification.map((c) => (
            <p key={c.key} className="text-sm text-zinc-700 dark:text-zinc-300">
              {sel.certification[c.key] ? "☑" : "☐"} {c.label}
            </p>
          ))}
          {sel.certification.final_comment && (
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
              {String(sel.certification.final_comment)}
            </p>
          )}
        </Card>

        {!readOnly && sel.status === "submitted" && (
          <Card>
            <label className={labelClass}>
              {selVariant.reviewerRole === "director" ? "Director" : "Manager"} comments / action points
            </label>
            <textarea
              className={inputClass}
              rows={3}
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              placeholder="Comments, decisions, action points…"
            />
            {err && <p className="mt-1 text-sm text-red-600">{err}</p>}
            <div className="mt-3 flex gap-2">
              <button className={btnPrimary} onClick={() => review("approve")}>
                Approve
              </button>
              <button className={btnGhost} onClick={() => review("return")}>
                Return for correction
              </button>
            </div>
          </Card>
        )}
      </div>
    );
  }

  const cmName = cms.find((c) => c.id === cm)?.name;
  const periodText = month
    ? monthLabel(month)
    : from || to
    ? `${from ? monthLabel(from) : "…"} – ${to ? monthLabel(to) : "…"}`
    : "All months";
  const statusText = STATUS_OPTIONS.find((o) => o.value === status)?.label ?? "All";
  const summary = [
    `${rows.length} report${rows.length === 1 ? "" : "s"}`,
    writer === "cm" ? "CM reports" : writer === "mis" ? "MIS reports" : null,
    hasCmReports && cm ? cmName ?? "One CM" : null,
    periodText,
    statusText,
    late ? "Late only" : null,
  ].filter(Boolean).join(" · ");
  // Who has nothing on file for the chosen month (only meaningful when the
  // list holds every filed report for that month).
  const notFiled =
    hasCmReports && month && !cm && !late && status === "filed" && !loading
      ? cms.filter((c) => !rows.some((r) => r.programmeManagerId === c.id))
      : [];
  const hasFilters = !!(cm || month || from || to || late || writer || status !== defaultStatus);
  const clear = () => {
    setStatus(defaultStatus);
    setCm("");
    setMonth("");
    setFrom("");
    setTo("");
    setLate(false);
    setWriter("");
  };
  const qs = filterQuery();

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {scope === "review" && !authorRole && (
          <div>
            <label className={labelClass}>Written by</label>
            <select className={inputClass} value={writer} onChange={(e) => setWriter(e.target.value)}>
              <option value="">CM and MIS</option>
              <option value="cm">Community Mobilisers</option>
              <option value="mis">MIS Supervisor</option>
            </select>
          </div>
        )}
        {hasCmReports && (
          <div>
            <label className={labelClass}>CM name</label>
            <select className={inputClass} value={cm} onChange={(e) => setCm(e.target.value)}>
              <option value="">All CMs</option>
              {cms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.code ? ` (${c.code})` : ""}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className={labelClass}>Status</label>
          <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>Month of work</label>
          <select
            className={inputClass}
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setFrom("");
              setTo("");
            }}
          >
            <option value="">Any month</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>From month</label>
          <select
            className={inputClass}
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setMonth("");
            }}
          >
            <option value="">—</option>
            {months.filter((m) => !to || m <= to).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>To month</label>
          <select
            className={inputClass}
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setMonth("");
            }}
          >
            <option value="">—</option>
            {months.filter((m) => !from || m >= from).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-end gap-2 pb-2 text-sm text-zinc-600 dark:text-zinc-300">
          <input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} />
          Late only
        </label>
        {hasFilters && (
          <div className="flex items-end">
            <button onClick={clear} className={`${btnGhost} w-full`}>
              Clear filters
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 text-sm text-zinc-600 dark:text-zinc-300">{loading ? "Loading…" : summary}</p>
        {bulkPdfHref && (
          <a
            href={withQuery(bulkPdfHref, qs)}
            className="rounded-lg border border-teal-600 bg-teal-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-teal-700"
          >
            ⬇ Download PDF
          </a>
        )}
        <a
          href={`/api/monthly/export?${qs}`}
          className="rounded-lg border border-teal-600 px-3 py-2 text-sm font-semibold text-teal-700 transition hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/30"
        >
          ⬇ Download Excel
        </a>
      </div>

      {/* A month still running (or not yet due) is not "missing". */}
      {notFiled.length > 0 && isFileableMonth(month) && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          Nothing filed for {monthLabel(month)}: {notFiled.map((c) => c.name).join(", ")}
        </p>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
      {loading ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : rows.length === 0 ? (
        <Empty>{hasFilters ? "No monthly reports match these filters." : "No monthly reports here."}</Empty>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.id}>
              <div className="flex items-center gap-3">
                <button
                  className="flex flex-1 items-center justify-between gap-3 text-left"
                  onClick={() => open(r.id)}
                >
                  <div>
                    <p className="font-semibold text-zinc-900 dark:text-zinc-50">
                      {workOf(r.monthStart)} · {r.pmName || "—"}
                      {r.late && (
                        <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                          Late
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {r.reportId}
                      {r.lastEditedAt ? " · corrected by office" : ""}
                    </p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_CLS[r.status]}`}>
                    {r.status}
                  </span>
                </button>
                {canDelete && (
                  <button
                    className="rounded px-1.5 py-0.5 text-xs font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                    onClick={async () => {
                      if (!window.confirm(`Delete monthly report ${r.reportId} permanently?`)) return;
                      try {
                        await apiFetch(`/api/monthly/${r.id}`, { method: "DELETE" });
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
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
