"use client";

import { useEffect, useState } from "react";
import { inputClass, labelClass, btnGhost } from "@/components/ui";

export interface DeleteSurveyResult {
  binId: string;
  householdId: string;
  counts: {
    cases: number;
    openCases: number;
    followups: number;
    closures: number;
    pendingClosures: number;
    notifications: number;
    supportLinked: number;
  };
  frappeId: string | null;
}

const MIN_REASON = 5;
const MAX_REASON = 500;

/**
 * "Move survey to the bin" — MIS, Programme Manager and Director. A reason is
 * required; the survey and its cases can be put back from "Deleted surveys".
 */
export default function DeleteSurveyDialog({
  surveyId,
  householdId,
  headName,
  frappeId,
  onClose,
  onDeleted,
  onGone,
}: {
  surveyId: string;
  householdId: string;
  headName: string | null;
  frappeId: string | null;
  onClose: () => void;
  onDeleted: (r: DeleteSurveyResult) => void;
  /** Someone else already deleted it (404). */
  onGone?: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function submit() {
    const text = reason.trim();
    if (text.length < MIN_REASON) {
      setErr(`Write why this survey is being deleted (at least ${MIN_REASON} characters).`);
      return;
    }
    if (text.length > MAX_REASON) {
      setErr(`Keep the reason under ${MAX_REASON} characters.`);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      // Plain fetch: a 404 here means someone else deleted it first, which the
      // caller treats as done rather than as an error.
      const res = await fetch(`/api/surveys/${surveyId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: text }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 404 && onGone) return onGone();
      if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
      // Stay busy: the caller navigates or closes, and a second click must not resend.
      onDeleted(data as DeleteSurveyResult);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="del-survey-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-5 text-left shadow-xl dark:bg-zinc-950">
        <h3 id="del-survey-title" className="text-base font-bold text-zinc-900 dark:text-zinc-50">
          Move survey to the bin
        </h3>
        <p className="mt-1 text-sm text-zinc-500">
          {householdId} · {headName || "Head of household not recorded"}
        </p>
        <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-300">
          The survey and the cases created from it (with their follow-ups and closure requests) move to the bin.
          MIS, Programme Manager or Director can restore them from “Deleted surveys”.
        </p>
        {frappeId && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
            This survey was already sent to the funder’s system as <span className="font-semibold">{frappeId}</span>.
            That copy stays there — it has to be handled in the funder’s system.
          </p>
        )}
        <label className={`${labelClass} mt-3`} htmlFor="del-survey-reason">
          Why is it being deleted? *
        </label>
        <textarea
          id="del-survey-reason"
          className={inputClass}
          rows={3}
          value={reason}
          maxLength={MAX_REASON}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Duplicate of another survey of the same household"
          autoFocus
        />
        <p className="mt-1 flex justify-between gap-2 text-xs text-zinc-400">
          <span>Do not write names — use household IDs.</span>
          <span>{reason.trim().length}/{MAX_REASON}</span>
        </p>
        {err && <p className="mt-1 text-sm text-red-600">{err}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
            onClick={submit}
            disabled={busy}
          >
            {busy ? "Moving…" : "Move to bin"}
          </button>
        </div>
      </div>
    </div>
  );
}
