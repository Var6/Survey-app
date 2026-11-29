"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch, formatDate } from "@/lib/client";
import { labelText, isFieldVisible, type Field, type Option } from "@/lib/questionnaire";
import {
  MONTHLY_VARIANTS,
  type MonthlyVariantKey,
} from "@/lib/monthly/variants";
import {
  defaultReportMonth,
  monthKey,
  monthLabel,
  monthRangeLabel,
  recentMonths,
} from "@/lib/monthly/month";
import { MONTHLY_DEADLINE_DAY, daysUntilDeadline, deadlineLabel } from "@/lib/monthly/deadline";
import type { SettlementStatus } from "@/lib/models";
import { Card, inputClass, labelClass, btnPrimary, btnGhost } from "@/components/ui";
import WeeklyDashboard from "@/components/WeeklyDashboard";
import SettlementControl from "@/components/SettlementControl";
import CaseStatsTable from "@/components/CaseStatsTable";

type Values = Record<string, unknown>;
type Cert = Record<string, boolean | string>;

interface Report {
  id: string;
  reportId: string;
  monthStart: string;
  monthEnd: string;
  status: "draft" | "submitted" | "returned" | "approved";
  dashboard: Record<string, unknown> | null;
  settlements: SettlementStatus[];
  data: Values;
  certification: Cert;
  directorComments: string | null;
  submittedAt?: string | null;
}

function optLabel(o: Option) {
  return o.hi && o.hi.trim() ? o.hi : o.en;
}

const STATUS_CLS: Record<string, string> = {
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  submitted: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  returned: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  approved: "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300",
};

export default function MonthlyReportForm({
  variantKey = "pm",
  basePath,
  initialMonth,
}: {
  /** Which monthly report this is — picks the questions, certification and
   *  submit rules. Defaults to the Programme Manager's report. */
  variantKey?: MonthlyVariantKey;
  /** The author's list page, e.g. "/cm/monthly". When set the form is the
   *  "new report" step of that list: a back link, a notice (not a locked
   *  form) when the month is already filed, and a return to the list once
   *  submitted. Without it the form behaves as before. */
  basePath?: string;
  /** Month to open on, "YYYY-MM". Defaults to the month that just finished. */
  initialMonth?: string;
}) {
  const variant = MONTHLY_VARIANTS[variantKey];
  const hi = variant.lang === "hi";
  const router = useRouter();
  const [month, setMonth] = useState<string>(initialMonth ?? defaultReportMonth());
  const [report, setReport] = useState<Report | null>(null);
  const [values, setValues] = useState<Values>({});
  const [settlements, setSettlements] = useState<SettlementStatus[]>([]);
  const [cert, setCert] = useState<Cert>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setMsg(null);
    setIssues([]);
    apiFetch<{ report: Report }>("/api/monthly", {
      method: "POST",
      body: JSON.stringify({ month }),
    })
      .then(({ report }) => {
        if (!alive) return;
        setReport(report);
        setValues(report.data || {});
        setSettlements(report.settlements || []);
        setCert(report.certification || {});
        setErr(null);
      })
      .catch((e) => {
        if (!alive) return;
        // Drop the previous month's report so it is never shown (or submitted)
        // under the month that was just refused.
        setReport(null);
        setErr(e.message);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [month]);

  const editable = report?.status === "draft" || report?.status === "returned";
  const setValue = (n: string, v: unknown) => setValues((s) => ({ ...s, [n]: v }));
  const caseStats =
    (report?.dashboard as { caseStats?: unknown } | null)?.caseStats as
      | { module: string; title: string; newCases: number; completed: number; open: number; overdue: number }[]
      | undefined;

  async function save(): Promise<boolean> {
    if (!report) return false;
    setErr(null);
    setMsg(null);
    setSaving(true);
    try {
      await apiFetch(`/api/monthly/${report.id}`, {
        method: "PATCH",
        body: JSON.stringify({ data: values, settlements, certification: cert }),
      });
      setMsg("Draft saved");
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function submit() {
    if (!report) return;
    // Say the month out loud once more — the label people check is "which
    // month's WORK", which is not the month they are filing in.
    const m = monthKey(new Date(report.monthStart));
    const sure = window.confirm(
      hi
        ? `आप ${monthLabel(m, "hi")} के काम की रिपोर्ट जमा कर रहे हैं — सही है?`
        : `You are submitting the report for the work of ${monthLabel(m)} — is that right?`
    );
    if (!sure) return;
    setIssues([]);
    setErr(null);
    const ok = await save();
    if (!ok) return;
    const res = await fetch(`/api/monthly/${report.id}/submit`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (Array.isArray(data.issues)) setIssues(data.issues);
      setErr(data.error || "Submit failed");
      return;
    }
    // Back to the list, which shows the success flash — the user should not
    // be left staring at their own filled-in, now locked, form. Navigate
    // before touching local state, or the locked-form notice flashes first.
    if (basePath) {
      router.push(`${basePath}?submitted=1`);
      return;
    }
    setReport(data.report as Report);
    setMsg(
      variant.reviewerRole === "director"
        ? "Submitted to Director ✓"
        : hi
        ? "Programme Manager को जमा हो गया ✓"
        : "Submitted to Programme Manager ✓"
    );
  }

  const backLink = basePath ? (
    <Link
      href={basePath}
      className="mb-3 inline-block text-sm font-medium text-teal-700 hover:underline dark:text-teal-400"
    >
      {hi ? "← मेरी रिपोर्ट" : "← Back to my reports"}
    </Link>
  ) : null;

  function renderField(field: Field) {
    if (!isFieldVisible(field, values)) return null;
    const value = values[field.name];
    let control: React.ReactNode;
    if (field.type === "select") {
      control = (
        <select
          className={inputClass}
          value={(value as string) || ""}
          disabled={!editable}
          onChange={(e) => setValue(field.name, e.target.value)}
        >
          <option value="">— select —</option>
          {(field.options || []).map((op) => (
            <option key={op.code} value={op.code}>
              {optLabel(op)}
            </option>
          ))}
        </select>
      );
    } else if (field.type === "integer") {
      control = (
        <input
          className={inputClass}
          type="text"
          inputMode="numeric"
          readOnly={!editable}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(e) => setValue(field.name, e.target.value.replace(/[^\d]/g, ""))}
        />
      );
    } else if (field.type === "multiselect") {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      control = (
        <div className="grid grid-cols-2 gap-1.5">
          {(field.options || []).map((op) => (
            <label
              key={op.code}
              className="flex items-center gap-2 rounded-lg border border-zinc-200 px-2 py-1.5 text-sm dark:border-zinc-800"
            >
              <input
                type="checkbox"
                disabled={!editable}
                checked={arr.includes(op.code)}
                onChange={() =>
                  setValue(
                    field.name,
                    arr.includes(op.code)
                      ? arr.filter((x) => x !== op.code)
                      : [...arr, op.code]
                  )
                }
              />
              <span className="text-zinc-700 dark:text-zinc-300">{optLabel(op)}</span>
            </label>
          ))}
        </div>
      );
    } else if (field.type === "date") {
      control = (
        <input
          className={inputClass}
          type="date"
          readOnly={!editable}
          value={(value as string) || ""}
          onChange={(e) => setValue(field.name, e.target.value)}
        />
      );
    } else if (field.type === "textarea") {
      control = (
        <textarea
          className={inputClass}
          rows={2}
          readOnly={!editable}
          value={(value as string) || ""}
          onChange={(e) => setValue(field.name, e.target.value)}
        />
      );
    } else {
      control = (
        <input
          className={inputClass}
          readOnly={!editable}
          value={(value as string) || ""}
          onChange={(e) => setValue(field.name, e.target.value)}
        />
      );
    }
    return (
      <div key={field.name}>
        <label className={labelClass}>
          {labelText(field.label)}
          {field.required && <span className="text-red-500"> *</span>}
        </label>
        {control}
      </div>
    );
  }

  // Kept on the error screen too, so a refused month is not a dead end.
  const picker = (
    <div className="flex items-center gap-2">
      <label htmlFor="report-month" className="text-xs text-zinc-500">
        {hi ? "किस महीने के काम की रिपोर्ट?" : "Which month's work?"}
      </label>
      <select
        id="report-month"
        className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        value={month}
        onChange={(e) => setMonth(e.target.value)}
      >
        {[...new Set([month, ...recentMonths(6)])]
          .sort()
          .reverse()
          .map((m) => (
            <option key={m} value={m}>
              {monthLabel(m, hi ? "hi" : "en")}
            </option>
          ))}
      </select>
    </div>
  );

  if (loading)
    return (
      <>
        {backLink}
        <p className="text-sm text-zinc-500">{hi ? "लोड हो रहा है…" : "Loading…"}</p>
      </>
    );
  if (!report)
    return (
      <>
        {backLink}
        <div className="space-y-3">
          <p className="text-sm text-red-600">
            {err || (hi ? "रिपोर्ट नहीं खुल सकी।" : "Could not open the report.")}
          </p>
          {picker}
        </div>
      </>
    );

  // The month this report covers, read from the stored monthStart with UTC
  // getters — formatDate(monthEnd) shows the 1st of the next month in India.
  const reportMonth = monthKey(new Date(report.monthStart));

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="font-bold text-zinc-900 dark:text-zinc-50">
          {hi
            ? `यह रिपोर्ट: ${monthLabel(reportMonth, "hi")} के काम की (${monthRangeLabel(report.monthStart, "hi")}) · अंतिम तारीख ${deadlineLabel(reportMonth, "hi")}`
            : `This report: work done in ${monthLabel(reportMonth)} (${monthRangeLabel(report.monthStart)}) · due by ${deadlineLabel(reportMonth)}`}
        </p>
        {hi && (
          <p className="text-xs text-zinc-500">
            Report for the work of {monthLabel(reportMonth)} ({monthRangeLabel(report.monthStart)}) · due by{" "}
            {deadlineLabel(reportMonth)}
          </p>
        )}
        <p className="text-xs text-zinc-500">
          {report.reportId}
          {report.submittedAt ? ` · ${hi ? "जमा" : "submitted"} ${formatDate(report.submittedAt)}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {picker}
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_CLS[report.status]}`}>
          {report.status}
        </span>
      </div>
      <DeadlineNote month={month} hi={hi} open={report.status === "draft" || report.status === "returned"} />
    </div>
  );

  // On the "new report" step a filed month is a dead end: say so and point at
  // the read-only view rather than render every field locked. The month
  // picker stays so they can move on to a month that is still open.
  if (basePath && !editable) {
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        {backLink}
        {header}
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2.5 text-sm text-teal-900 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-200">
          <p className="font-semibold">
            {hi
              ? `${monthLabel(reportMonth, "hi")} के काम की रिपोर्ट पहले ही जमा हो चुकी है।`
              : `The report for ${monthLabel(reportMonth)} is already submitted.`}
          </p>
          <p className="mt-1">
            <Link
              href={`${basePath}/${report.id}`}
              className="font-semibold underline underline-offset-2"
            >
              {hi ? "देखें" : "View it"}
            </Link>
            <span className="text-teal-800/80 dark:text-teal-300/80">
              {" · "}
              {hi
                ? "नई रिपोर्ट के लिए ऊपर दूसरा महीना चुनें।"
                : "Pick another month above to start a new one."}
            </span>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {backLink}
      {header}

      {report.status === "returned" && report.directorComments && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          {hi ? "सुधार हेतु वापस भेजा गया" : "Returned"} (
          {variant.reviewerRole === "director" ? "Director" : "Programme Manager"}):{" "}
          {report.directorComments}
        </div>
      )}

      <div>
        <h2 className="mb-2 text-sm font-bold text-zinc-900 dark:text-zinc-50">
          {hi ? "मासिक कार्य सारांश (ऐप से अपने-आप)" : "Monthly summary dashboard (auto)"}
        </h2>
        <WeeklyDashboard
          // @ts-expect-error dashboard is a loose shape
          dashboard={report.dashboard}
          periodLabel="month"
          scope={variantKey === "cm" ? "cm" : "programme"}
        />
      </div>

      {caseStats && (
        <div>
          <h2 className="mb-2 text-sm font-bold text-zinc-900 dark:text-zinc-50">
            Action cases &amp; service follow-up (auto)
          </h2>
          <CaseStatsTable rows={caseStats} />
        </div>
      )}

      {variant.hasSettlementControl && (
        <div>
          <h2 className="mb-2 text-sm font-bold text-zinc-900 dark:text-zinc-50">
            Settlement-wise oversight (traffic-light)
          </h2>
          <SettlementControl value={settlements} onChange={setSettlements} readOnly={!editable} />
        </div>
      )}

      {variant.sections.map((section) => (
        <div key={section.id} className="space-y-3">
          <div className="flex items-center gap-2 border-b border-zinc-200 pb-1 dark:border-zinc-800">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-teal-100 text-xs font-bold text-teal-800 dark:bg-teal-900/40 dark:text-teal-300">
              {section.id}
            </span>
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
              {labelText(section.title)}
            </h2>
          </div>
          {section.items.map((f) => renderField(f as Field))}
        </div>
      ))}

      <div className="space-y-2">
        <div className="flex items-center gap-2 border-b border-zinc-200 pb-1 dark:border-zinc-800">
          <span className="flex h-6 w-6 items-center justify-center rounded bg-teal-100 text-xs font-bold text-teal-800 dark:bg-teal-900/40 dark:text-teal-300">
            ✓
          </span>
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
            {hi ? "घोषणा / Declaration" : "Certification"}
          </h2>
        </div>
        {variant.certification.map((c) => (
          <label key={c.key} className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              className="mt-1"
              disabled={!editable}
              checked={!!cert[c.key]}
              onChange={(e) => setCert((s) => ({ ...s, [c.key]: e.target.checked }))}
            />
            <span>{c.label}</span>
          </label>
        ))}
        <div>
          <label className={labelClass}>
            {hi ? "अंतिम टिप्पणी (वैकल्पिक)" : "Final comment"}
          </label>
          <textarea
            className={inputClass}
            rows={2}
            readOnly={!editable}
            value={(cert.final_comment as string) || ""}
            onChange={(e) => setCert((s) => ({ ...s, final_comment: e.target.value }))}
          />
        </div>
      </div>

      {issues.length > 0 && (
        <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          <p className="font-semibold">
            {hi ? "जमा करने से पहले यह पूरा करें:" : "Fix before submitting:"}
          </p>
          <ul className="ml-4 list-disc">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </div>
      )}
      {msg && <p className="text-sm text-teal-700 dark:text-teal-400">{msg}</p>}
      {err && issues.length === 0 && <p className="text-sm text-red-600">{err}</p>}

      {editable && (
        <div className="flex gap-2 pt-2">
          <button className={btnGhost} onClick={save} disabled={saving}>
            {saving ? (hi ? "सेव हो रहा है…" : "Saving…") : hi ? "ड्राफ्ट सेव करें" : "Save draft"}
          </button>
          <button className={btnPrimary} onClick={submit} disabled={saving}>
            {variant.reviewerRole === "director"
              ? "Submit to Director"
              : hi
              ? "Programme Manager को जमा करें"
              : "Submit to Programme Manager"}
          </button>
        </div>
      )}
    </div>
  );
}


/** "Due by 4 November 2026" — turns amber in the last days and red once late. */
function DeadlineNote({ month, hi, open }: { month: string; hi: boolean; open: boolean }) {
  const left = daysUntilDeadline(month);
  const when = deadlineLabel(month, hi ? "hi" : "en");
  const tone =
    !open
      ? "text-zinc-500"
      : left < 0
      ? "text-red-600 dark:text-red-400"
      : left <= 1
      ? "text-amber-600 dark:text-amber-400"
      : "text-zinc-500";
  return (
    <p className={`basis-full text-xs ${tone}`}>
      {hi
        ? `जमा करने की अंतिम तारीख़ (हर महीने की ${MONTHLY_DEADLINE_DAY} तारीख़): ${when}`
        : `Due by the ${MONTHLY_DEADLINE_DAY}th of the month — ${when}`}
      {open && left < 0 && (hi ? " · देर हो चुकी है" : " · overdue")}
      {open && left >= 0 && left <= 3 && (hi ? ` · ${left} दिन बाक़ी` : ` · ${left === 0 ? "due today" : `${left} day${left === 1 ? "" : "s"} left`}`)}
    </p>
  );
}
