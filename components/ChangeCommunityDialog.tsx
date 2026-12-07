"use client";

import { useEffect, useState } from "react";
import { useSettlements } from "@/lib/useSettlements";
import { btnGhost, btnPrimary, inputClass, labelClass } from "@/components/ui";

export interface MoveTarget {
  id: string;
  householdId: string;
  settlementCode: string;
}
export interface MoveResult {
  id: string;
  householdId: string;
  ok: boolean;
  newHouseholdId?: string;
  error?: string;
}

/**
 * Move one or more surveys to another community (MIS, Programme Manager,
 * Director). Each gets a new household ID; its cases and support records move
 * with it. Runs one survey at a time and reports each result.
 */
export default function ChangeCommunityDialog({
  surveys,
  onClose,
  onDone,
}: {
  surveys: MoveTarget[];
  onClose: () => void;
  onDone: (results: MoveResult[]) => void;
}) {
  const { settlements } = useSettlements(true);
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<MoveResult[]>([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const fromNames = [...new Set(surveys.map((s) => settlements.find((c) => c.code === s.settlementCode)?.label ?? s.settlementCode))];
  const done = results.length === surveys.length && results.length > 0;

  async function move() {
    if (!code) return setErr("Choose the community to move to.");
    if (reason.trim().length < 5) return setErr("Write why the community is being changed (at least 5 characters).");
    setErr(null);
    setBusy(true);
    const out: MoveResult[] = [];
    for (const s of surveys) {
      try {
        const res = await fetch(`/api/surveys/${s.id}/community`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ settlementCode: code, reason: reason.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        out.push(
          res.ok
            ? { id: s.id, householdId: s.householdId, ok: true, newHouseholdId: data.householdId }
            : { id: s.id, householdId: s.householdId, ok: false, error: data.error || `Failed (${res.status})` }
        );
      } catch (e) {
        out.push({ id: s.id, householdId: s.householdId, ok: false, error: (e as Error).message });
      }
      setResults([...out]);
    }
    setBusy(false);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center print:hidden"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target !== e.currentTarget || busy) return;
        if (done) onDone(results);
        else onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl dark:bg-zinc-950">
        <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">
          Change community{surveys.length > 1 ? ` · ${surveys.length} surveys` : ""}
        </h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
          {surveys.length === 1 ? surveys[0].householdId : `${surveys.length} households`} from {fromNames.join(", ")}.
          Each gets a <span className="font-semibold">new household ID</span> in the new community (the old one is kept in its
          history). Its cases and support records move with it. A survey already sent to the funder is sent again.
        </p>

        {!done && (
          <>
            <label className={`${labelClass} mt-4`}>Move to *</label>
            <select className={inputClass} value={code} onChange={(e) => setCode(e.target.value)} disabled={busy}>
              <option value="">Choose…</option>
              {settlements
                .filter((c) => !(surveys.length && surveys.every((s) => s.settlementCode === c.code)))
                .map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
            </select>
            <label className={`${labelClass} mt-3`}>Why? *</label>
            <textarea
              className={inputClass}
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Entered under Rajendranagar, household is in Baxaghat"
              disabled={busy}
            />
            <p className="mt-1 text-xs text-zinc-400">Do not write names — use household IDs.</p>
          </>
        )}

        {results.length > 0 && (
          <ul className="mt-4 max-h-56 space-y-1 overflow-y-auto text-sm">
            {results.map((r) => (
              <li key={r.id} className={r.ok ? "text-teal-700 dark:text-teal-400" : "text-red-600"}>
                {r.ok ? `✓ ${r.householdId} → ${r.newHouseholdId}` : `✗ ${r.householdId}: ${r.error}`}
              </li>
            ))}
            {busy && <li className="text-zinc-400">Moving {results.length + 1} of {surveys.length}…</li>}
          </ul>
        )}
        {err && <p className="mt-2 text-sm text-red-600">{err}</p>}

        <div className="mt-4 flex justify-end gap-2">
          {done ? (
            <button type="button" className={btnPrimary} onClick={() => onDone(results)}>
              Done
            </button>
          ) : (
            <>
              <button type="button" className={btnGhost} onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="button" className={btnPrimary} onClick={move} disabled={busy}>
                {busy ? "Moving…" : `Move ${surveys.length > 1 ? `${surveys.length} surveys` : "survey"}`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
