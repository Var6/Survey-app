"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { apiFetch, formatDate } from "@/lib/client";
import { Card, Empty, Badge, inputClass, btnGhost } from "@/components/ui";
import { useSettlements } from "@/lib/useSettlements";
import Pagination from "@/components/Pagination";
import DeleteSurveyDialog from "@/components/DeleteSurveyDialog";
import ChangeCommunityDialog from "@/components/ChangeCommunityDialog";

const PAGE_SIZE = 100;
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

interface Summary {
  complete: number;
  partial: number;
  refused: number;
  synced: number;
  notSynced: number;
}

/** Path of the survey form for the area the list is shown in. */
function formPath(pathname: string): string {
  if (pathname.startsWith("/director")) return "/director/surveys/new";
  if (pathname.startsWith("/pm")) return "/pm/survey/new";
  if (pathname.startsWith("/mis")) return "/mis/survey/new";
  return "/cm/survey/new";
}

interface SurveyRow {
  id: string;
  householdId: string;
  settlementCode: string;
  settlementLabel: string;
  mobiliserName: string | null;
  headName: string | null;
  totalMembers: number | null;
  status: string;
  sync: { status: string; frappeId: string | null };
  createdAt: string;
}
interface CM {
  id: string;
  name: string;
}

export default function SurveysClient({
  scope,
}: {
  scope: "director" | "cm" | "mis";
}) {
  // "mis" scope covers the Programme Manager screens too — every office role
  // gets the same filters and export the Director has; only CMs are narrowed
  // to their own surveys.
  const isDirector = scope === "director" || scope === "mis";
  const canExport = isDirector;
  // Every office role can move a survey to the bin (and restore it from there).
  const canDelete = isDirector;
  const pathname = usePathname();
  const binPath = `/${pathname.split("/")[1] ?? ""}/surveys-deleted`;
  // Dashboard boxes open this page with filters already set (?settlement=…&pwd=1).
  const urlParams = useSearchParams();
  const pick = (k: string) => urlParams.get(k) ?? "";
  const { settlements } = useSettlements(true);
  const [rows, setRows] = useState<SurveyRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [mobilisers, setMobilisers] = useState<CM[]>([]);
  const [deleting, setDeleting] = useState<SurveyRow | null>(null);
  // Office staff can pick surveys and move them to another community together.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [moving, setMoving] = useState(false);
  const [moveNote, setMoveNote] = useState<string | null>(null);
  // "Moved to the bin" line — from a delete here, or ?deleted=<householdId>
  // when the detail page sends the user back after deleting.
  const [deleted, setDeleted] = useState<{ householdId: string; cases?: number; binId?: string } | null>(() =>
    pick("deleted") ? { householdId: pick("deleted") } : null
  );

  const [mobiliserId, setMobiliserId] = useState(() => pick("mobiliserId"));
  const [settlement, setSettlement] = useState(() => pick("settlement"));
  const [sync, setSync] = useState(() => pick("sync"));
  const [status, setStatus] = useState(() => pick("status"));
  const [pwd, setPwd] = useState(() => pick("pwd") === "1");
  const [escalated, setEscalated] = useState(() => pick("escalated") === "1");
  // Dates are typed first, then applied with the button; the applied pair is
  // what the list and every export use.
  const [fromDraft, setFromDraft] = useState(() => pick("from"));
  const [toDraft, setToDraft] = useState(() => pick("to"));
  const [from, setFrom] = useState(() => pick("from"));
  const [to, setTo] = useState(() => pick("to"));
  const rangeInvalid = !!fromDraft && !!toDraft && fromDraft > toDraft;
  const dirty = fromDraft !== from || toDraft !== to;

  /** The filters only — no paging. The list adds a page; exports use it as is. */
  const query = useCallback(() => {
    const p = new URLSearchParams();
    if (isDirector && mobiliserId) p.set("mobiliserId", mobiliserId);
    if (settlement) p.set("settlement", settlement);
    if (sync) p.set("sync", sync);
    if (status) p.set("status", status);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (pwd) p.set("pwd", "1");
    if (escalated) p.set("escalated", "1");
    return p.toString();
  }, [isDirector, mobiliserId, settlement, sync, status, from, to, pwd, escalated]);

  // Any filter change starts again from page 1.
  useEffect(() => {
    setPage(1);
  }, [mobiliserId, settlement, sync, status, from, to, pwd, escalated]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await apiFetch<{ surveys: SurveyRow[]; total: number; summary: Summary }>(
        `/api/surveys?${query()}&limit=${PAGE_SIZE}&page=${page}`
      );
      // The last row of the last page was just deleted: show the page before.
      const last = Math.max(Math.ceil(r.total / PAGE_SIZE), 1);
      if (page > last) {
        setPage(last);
        return;
      }
      setRows(r.surveys);
      setTotal(r.total);
      setSummary(r.summary);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [query, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (isDirector) {
      apiFetch<{ users: CM[] }>("/api/users")
        .then(({ users }) => setMobilisers(users))
        .catch(() => {});
    }
  }, [isDirector]);


  return (
    <div className="space-y-4">
      {/* Filters */}
      <Card>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {isDirector && (
            <select className={inputClass} value={mobiliserId} onChange={(e) => setMobiliserId(e.target.value)}>
              <option value="">All mobilisers</option>
              {mobilisers.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          )}
          <select className={inputClass} value={settlement} onChange={(e) => setSettlement(e.target.value)}>
            <option value="">All settlements</option>
            {settlements.map((s) => (
              <option key={s.code} value={s.code}>{s.label}</option>
            ))}
          </select>
          <select className={inputClass} value={sync} onChange={(e) => setSync(e.target.value)}>
            <option value="">Any sync status</option>
            <option value="synced">Synced</option>
            <option value="unsynced">Not synced</option>
            <option value="failed">Failed</option>
            <option value="pending">Pending</option>
          </select>
          <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            <option value="complete">Complete</option>
            <option value="partial">Incomplete (partial)</option>
            <option value="refused_midway">Refused midway</option>
          </select>
        </div>

        {(pwd || escalated) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {pwd && (
              <button type="button" onClick={() => setPwd(false)} className="rounded-full bg-teal-100 px-3 py-1 text-xs font-medium text-teal-800 dark:bg-teal-950/50 dark:text-teal-300">
                Households with a person with disability ✕
              </button>
            )}
            {escalated && (
              <button type="button" onClick={() => setEscalated(false)} className="rounded-full bg-red-100 px-3 py-1 text-xs font-medium text-red-800 dark:bg-red-950/50 dark:text-red-300">
                Escalated to Director ✕
              </button>
            )}
          </div>
        )}

        {/* Date range: type the dates, then Apply */}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-500">From date</span>
            <input
              type="date"
              className={inputClass}
              value={fromDraft}
              max={toDraft || todayIst()}
              onChange={(e) => setFromDraft(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-500">To date</span>
            <input
              type="date"
              className={inputClass}
              value={toDraft}
              min={fromDraft || undefined}
              max={todayIst()}
              onChange={(e) => setToDraft(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
            disabled={rangeInvalid || !dirty}
            onClick={() => {
              setFrom(fromDraft);
              setTo(toDraft);
            }}
          >
            Apply filter
          </button>
          {(from || to || fromDraft || toDraft) && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => {
                setFromDraft("");
                setToDraft("");
                setFrom("");
                setTo("");
              }}
            >
              Clear dates
            </button>
          )}
          {rangeInvalid && (
            <span className="text-xs text-red-600">“From” must be on or before “To”.</span>
          )}
        </div>

        {canExport && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-500">
              Exports include every filter above ({total.toLocaleString("en-IN")} survey{total === 1 ? "" : "s"}):
            </span>
            <a href={`/api/surveys/export?${query()}`} className={btnGhost}>
              ⬇ Excel
            </a>
            <a href={`/api/surveys/export?${query()}&format=csv`} className={btnGhost}>
              ⬇ CSV
            </a>
            <a
              href={`${pathname.replace(/\/surveys.*$/, "")}/surveys-print?${query()}`}
              className={btnGhost}
            >
              ⬇ PDF
            </a>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-500">
        <span className="font-medium text-zinc-700 dark:text-zinc-200">
          {loading && rows.length === 0 ? "Loading…" : `${total.toLocaleString("en-IN")} survey${total === 1 ? "" : "s"}`}
          {(from || to) && ` · ${from || "start"} → ${to || "today"}`}
        </span>
        {summary && total > 0 && (
          <>
            <span>Complete {summary.complete.toLocaleString("en-IN")}</span>
            <span>Incomplete {(summary.partial + summary.refused).toLocaleString("en-IN")}</span>
            <span>Synced {summary.synced.toLocaleString("en-IN")}</span>
            <span>Not synced {summary.notSynced.toLocaleString("en-IN")}</span>
          </>
        )}
        {canDelete && (
          <Link href={binPath} className="ml-auto text-xs font-medium text-teal-600 hover:underline dark:text-teal-400">
            Deleted surveys →
          </Link>
        )}
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {deleted && (
        <p className="flex flex-wrap items-center gap-x-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">
          <span>
            Survey {deleted.householdId} moved to the bin
            {deleted.cases ? ` with ${deleted.cases} case${deleted.cases === 1 ? "" : "s"}` : ""}.
          </span>
          <Link href={deleted.binId ? `${binPath}?open=${deleted.binId}` : binPath} className="font-semibold underline">
            Deleted surveys
          </Link>
          <button type="button" onClick={() => setDeleted(null)} className="ml-auto text-xs opacity-70 hover:opacity-100" aria-label="Dismiss">
            ✕
          </button>
        </p>
      )}

      {canDelete && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            className="rounded px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
            onClick={() =>
              setSelected((cur) => (rows.every((r) => cur.has(r.id)) ? new Set() : new Set(rows.map((r) => r.id))))
            }
          >
            {rows.every((r) => selected.has(r.id)) ? "Clear selection" : "Select all on this page"}
          </button>
          {selected.size > 0 && (
            <>
              <span className="text-zinc-500">{selected.size} selected</span>
              <button
                type="button"
                className="rounded-lg border border-teal-600 px-3 py-1 text-xs font-semibold text-teal-700 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/30"
                onClick={() => setMoving(true)}
              >
                Change community…
              </button>
              <button type="button" className="text-xs text-zinc-500 hover:underline" onClick={() => setSelected(new Set())}>
                Clear
              </button>
            </>
          )}
        </div>
      )}
      {moveNote && (
        <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">
          <span>{moveNote}</span>
          <button type="button" onClick={() => setMoveNote(null)} className="ml-auto text-xs opacity-70 hover:opacity-100" aria-label="Dismiss">
            ✕
          </button>
        </p>
      )}

      {!loading && rows.length === 0 ? (
        <Empty>No surveys match these filters yet.</Empty>
      ) : (
        <div className={`space-y-2 ${loading ? "opacity-60" : ""}`}>
          {rows.map((r) => (
            <Card key={r.id}>
              <div className="flex items-start justify-between gap-3">
                {canDelete && (
                  <input
                    type="checkbox"
                    className="mt-1.5"
                    aria-label={`Select ${r.householdId}`}
                    checked={selected.has(r.id)}
                    onChange={(e) =>
                      setSelected((cur) => {
                        const next = new Set(cur);
                        if (e.target.checked) next.add(r.id);
                        else next.delete(r.id);
                        return next;
                      })
                    }
                  />
                )}
                <Link href={`${pathname}/${r.id}`} className="min-w-0 flex-1">
                  <p className="font-semibold text-zinc-900 dark:text-zinc-50">
                    {r.headName || "—"}{" "}
                    <span className="text-xs font-normal text-zinc-400">
                      {r.householdId}
                    </span>
                  </p>
                  <p className="text-sm text-zinc-500">
                    {r.settlementLabel}
                    {r.totalMembers != null ? ` · ${r.totalMembers} members` : ""}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    {isDirector && r.mobiliserName ? `${r.mobiliserName} · ` : ""}
                    {formatDate(r.createdAt)} · <span className="text-teal-600 dark:text-teal-400">देखें / View</span>
                  </p>
                </Link>
                <div className="flex flex-col items-end gap-1.5">
                  <Badge value={r.status} />
                  <Badge value={r.sync.status} />
                  {r.status !== "complete" && (
                    <Link
                      href={`${formPath(pathname)}?resume=${r.id}`}
                      className="rounded px-1.5 py-0.5 text-xs font-medium text-teal-600 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/30"
                    >
                      {scope === "cm" ? "जारी रखें" : "Resume"}
                    </Link>
                  )}
                  {/* Office roles can also correct a completed survey. */}
                  {r.status === "complete" && scope !== "cm" && (
                    <Link
                      href={`${formPath(pathname)}?edit=${r.id}`}
                      className="rounded px-1.5 py-0.5 text-xs font-medium text-teal-600 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/30"
                    >
                      Edit
                    </Link>
                  )}
                  {canDelete && (
                    <button
                      className="rounded px-1.5 py-0.5 text-xs font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                      onClick={() => setDeleting(r)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Pagination
        page={page}
        pages={Math.max(Math.ceil(total / PAGE_SIZE), 1)}
        total={total}
        pageSize={PAGE_SIZE}
        busy={loading}
        onPage={(p) => {
          setPage(p);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />

      {moving && (
        <ChangeCommunityDialog
          surveys={rows.filter((r) => selected.has(r.id)).map((r) => ({ id: r.id, householdId: r.householdId, settlementCode: r.settlementCode }))}
          onClose={() => setMoving(false)}
          onDone={(results) => {
            setMoving(false);
            const moved = results.filter((x) => x.ok).length;
            const failed = results.length - moved;
            setMoveNote(
              `${moved} survey${moved === 1 ? "" : "s"} moved to the new community with new household IDs` +
                (failed ? `; ${failed} could not be moved (see the reason in the dialog and try again)` : "") +
                "."
            );
            setSelected(new Set());
            load();
          }}
        />
      )}
      {deleting && (
        <DeleteSurveyDialog
          surveyId={deleting.id}
          householdId={deleting.householdId}
          headName={deleting.headName}
          frappeId={deleting.sync.frappeId}
          onClose={() => setDeleting(null)}
          onDeleted={(res) => {
            setDeleting(null);
            setDeleted({ householdId: res.householdId, cases: res.counts.cases, binId: res.binId });
            load();
          }}
          onGone={() => {
            setDeleting(null);
            load();
          }}
        />
      )}
    </div>
  );
}
