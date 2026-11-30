"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/client";
import { monthKey, monthLabel, recentMonths } from "@/lib/monthly/month";
import { Card, inputClass, labelClass, btnPrimary, btnGhost } from "@/components/ui";

/**
 * MIS / Director: move a report to the month whose WORK it holds (e.g. an
 * October write-up filed as "November"). The server rebuilds the report id,
 * the month dates, the deadline and the saved figures, writes the history and
 * tells the author; this only collects the month and the reason.
 */
export default function MonthlyChangeMonth({
  report,
  onChanged,
}: {
  report: { id: string; reportId: string; monthStart: string; updatedAt?: string };
  /** Called with the moved report once the server has saved it. */
  onChanged: (report: { id: string }) => void | Promise<void>;
}) {
  const current = monthKey(new Date(report.monthStart));
  // The last 12 finished months — the same rule the server checks
  // (isFileableMonth), so every option here can be chosen.
  const options = recentMonths(12).filter((m) => m !== current);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!open) {
    return (
      <button className={btnGhost} onClick={() => setOpen(true)}>
        Change month of work
      </button>
    );
  }

  async function move() {
    setErr(null);
    if (!to) return setErr("Choose the month whose work this report holds.");
    if (reason.trim().length < 5) return setErr("Write why the month is changing (at least 5 letters).");
    const sure = window.confirm(
      `Move ${report.reportId} from ${monthLabel(current)} to ${monthLabel(to)}?\n\nThe report id, the due date and the saved figures change with it, and the author is told.`
    );
    if (!sure) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ report: { id: string }; previousReportId: string }>(
        `/api/monthly/${report.id}/month`,
        {
          method: "POST",
          body: JSON.stringify({ month: to, reason: reason.trim(), expectedUpdatedAt: report.updatedAt }),
        }
      );
      setOpen(false);
      setTo("");
      setReason("");
      await onChanged(res.report);
    } catch (e) {
      // The server's words as they are — e.g. which report already holds
      // that month and what to do about it first.
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <p className="mb-2 text-sm font-semibold text-zinc-900 dark:text-zinc-50">Change month of work</p>
      <p className="mb-3 text-xs text-zinc-500">
        Now: work of {monthLabel(current)} ({report.reportId}). Pick the month whose work this report
        really holds.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor="change-month-to">
            Move to
          </label>
          <select
            id="change-month-to"
            className={inputClass}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          >
            <option value="">— choose month —</option>
            {options.map((m) => (
              <option key={m} value={m}>
                Work of {monthLabel(m)}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={labelClass} htmlFor="change-month-reason">
            Reason <span className="text-red-500">*</span>
          </label>
          <textarea
            id="change-month-reason"
            className={inputClass}
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Filed in November for October's work"
          />
        </div>
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-3 flex gap-2">
        <button className={btnPrimary} onClick={move} disabled={busy}>
          {busy ? "Moving…" : "Move report"}
        </button>
        <button
          className={btnGhost}
          onClick={() => {
            setOpen(false);
            setErr(null);
          }}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </Card>
  );
}
