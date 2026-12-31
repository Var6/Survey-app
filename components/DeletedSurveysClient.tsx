"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, formatDate } from "@/lib/client";
import { useSettlements } from "@/lib/useSettlements";
import { PageHeaderBroadcast } from "./PageHeader";
import Pagination from "./Pagination";
import { Field, inputCls, ROLE_LABEL } from "./case-ui";
import { Badge } from "./ui";

type BinTab = "deleted" | "restored";
/** "restoring": a restore is under way, or one crashed half-way (it can be retried). */
type BinStatus = BinTab | "restoring";
const tabOf = (s: BinStatus): BinTab => (s === "restored" ? "restored" : "deleted");

interface Counts {
  cases: number;
  openCases: number;
  followups: number;
  closures: number;
  pendingClosures: number;
  notifications: number;
  supportLinked: number;
}
interface Entry {
  id: string;
  status: BinStatus;
  surveyId: string;
  householdId: string;
  settlementCode: string;
  headName: string | null;
  mobiliserName: string | null;
  surveyStatus: string;
  surveyCreatedAt: string;
  frappeId: string | null;
  reason: string;
  deletedAt: string;
  deletedBy: string;
  deletedByRole: string;
  counts: Counts;
  restoredAt: string | null;
  restoredBy: string | null;
}
interface ListResp {
  entries: Entry[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  inBin: number;
}

const PAGE_SIZE = 50;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "4 cases (2 open), 3 follow-ups, 1 pending closure, 2 support records linked" */
function countsLine(c: Counts): string {
  const parts = [plural(c.cases, "case") + (c.cases ? ` (${c.openCases} open)` : "")];
  if (c.followups) parts.push(plural(c.followups, "follow-up"));
  if (c.pendingClosures) parts.push(plural(c.pendingClosures, "pending closure"));
  else if (c.closures) parts.push(plural(c.closures, "closure record"));
  if (c.supportLinked) parts.push(`${plural(c.supportLinked, "support record")} linked`);
  return parts.join(", ");
}

type SendResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

/** A bin write whose 404/409 (someone else restored or removed it first) the caller handles. */
async function send<T>(url: string, method: string): Promise<SendResult<T>> {
  const res = await fetch(url, { method });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, data: data as T };
  return { ok: false, status: res.status, error: (data as { error?: string }).error || `Request failed (${res.status})` };
}

const when = (d: string) =>
  `${formatDate(d)}, ${new Date(d).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;

/**
 * Deleted surveys — the survey bin. MIS, Programme Manager and Director can
 * restore a survey with its cases; only the Director can remove one for good.
 */
export default function DeletedSurveysClient({ canPurge = false }: { canPurge?: boolean }) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const area = `/${pathname.split("/")[1] ?? ""}`;
  const { settlements } = useSettlements(true);
  const communityLabel = (code: string) => settlements.find((s) => s.code === code)?.label ?? code;

  const [tab, setTab] = useState<BinTab>("deleted");
  const [page, setPage] = useState(1);
  const [settlement, setSettlement] = useState("");
  const [qText, setQText] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ text: string; href?: string; warn?: boolean } | null>(null);
  // Entries with a restore/remove in flight — one card finishing never re-enables another.
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [cardErr, setCardErr] = useState<Record<string, string>>({});
  // Deep link (?open=<id>) to an entry that is not on the current page.
  const [pinned, setPinned] = useState<Entry | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setQ(qText.trim()); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [qText]);
  useEffect(() => { setPage(1); }, [tab, settlement]);

  // Only the latest request may write the list: a slow answer for an old tab,
  // page or filter is dropped.
  const seq = useRef(0);
  const load = useCallback(async (): Promise<ListResp | null> => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const p = new URLSearchParams({ status: tab, page: String(page), pageSize: String(PAGE_SIZE) });
      if (settlement) p.set("settlement", settlement);
      if (q) p.set("q", q);
      const r = await apiFetch<ListResp>(`/api/deleted-surveys?${p}`);
      if (n !== seq.current) return null;
      // The last entries of the last page went (restored/removed): step back
      // to the last page that still exists; that page change loads again.
      if (page > r.pages) {
        setPage(r.pages);
        return null;
      }
      setData(r);
      setErr(null);
      setLoading(false);
      return r;
    } catch (e) {
      if (n !== seq.current) return null;
      setErr((e as Error).message);
      setLoading(false);
      return null;
    }
  }, [tab, page, settlement, q]);
  useEffect(() => { load(); }, [load]);

  // Deep link from a notification: open the right tab and keep the entry at the top.
  const openParam = sp.get("open");
  useEffect(() => {
    if (!openParam) return;
    apiFetch<{ entry: Entry }>(`/api/deleted-surveys/${openParam}`)
      .then(({ entry }) => {
        setTab(tabOf(entry.status));
        setPinned(entry);
      })
      .catch((e) => setErr((e as Error).message));
  }, [openParam]);

  // Scroll to the deep-linked entry once it is on screen.
  const scrolled = useRef<string | null>(null);
  useEffect(() => {
    if (!openParam || scrolled.current === openParam) return;
    const el = document.getElementById(`bin-${openParam}`);
    if (!el) return;
    scrolled.current = openParam;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [openParam, data, pinned]);

  const listed = data?.entries ?? [];
  const entries =
    pinned && tabOf(pinned.status) === tab && !listed.some((e) => e.id === pinned.id) ? [pinned, ...listed] : listed;

  const clearCardErr = (id: string) =>
    setCardErr((m) => {
      const next = { ...m };
      delete next[id];
      return next;
    });

  const hasFilters = !!(settlement || q);
  // The export takes the tab and filters on screen (every page, not just this one).
  const exportQuery = () => {
    const p = new URLSearchParams({ status: tab });
    if (settlement) p.set("settlement", settlement);
    if (q) p.set("q", q);
    return p.toString();
  };
  const clear = () => { setSettlement(""); setQText(""); setQ(""); };

  const markBusy = (id: string, on: boolean) =>
    setBusy((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /**
   * 404/409: someone else restored or removed it meanwhile. Keep the server's
   * message on the card, reload, and if the card has left this tab say it at
   * the top instead.
   */
  async function alreadyHandled(e: Entry, message: string) {
    setCardErr((m) => ({ ...m, [e.id]: message }));
    if (pinned?.id === e.id) setPinned(null);
    const fresh = await load();
    if (!fresh?.entries.some((x) => x.id === e.id)) {
      setFlash({ text: `Survey ${e.householdId}: ${message}`, warn: true });
    }
  }

  async function restore(e: Entry) {
    if (
      !window.confirm(
        `Restore survey ${e.householdId}${e.counts.cases ? ` and its ${plural(e.counts.cases, "case")}` : ""}? Everything goes back exactly as it was when it was deleted.`
      )
    )
      return;
    markBusy(e.id, true);
    clearCardErr(e.id);
    try {
      const r = await send<{ surveyId: string; householdId: string; cases: number }>(
        `/api/deleted-surveys/${e.id}/restore`,
        "POST"
      );
      if (!r.ok) {
        if (r.status === 404 || r.status === 409) await alreadyHandled(e, r.error);
        else setCardErr((m) => ({ ...m, [e.id]: r.error }));
        return;
      }
      setFlash({
        text: `Survey ${r.data.householdId} restored${r.data.cases ? ` with ${plural(r.data.cases, "case")}` : ""}.`,
        href: `${area}/surveys/${r.data.surveyId}`,
      });
      if (pinned?.id === e.id) setPinned(null);
      await load();
    } catch (err2) {
      setCardErr((m) => ({ ...m, [e.id]: (err2 as Error).message }));
    } finally {
      markBusy(e.id, false);
    }
  }

  async function purge(e: Entry) {
    if (
      !window.confirm(
        `Remove survey ${e.householdId} for good?\n\nThis cannot be undone: the survey${e.counts.cases ? `, its ${plural(e.counts.cases, "case")}` : ""} and their follow-ups and closures are erased from this app.` +
          (e.frappeId ? `\n\nThe funder's copy (${e.frappeId}) is NOT removed — handle it in the funder's system.` : "")
      )
    )
      return;
    markBusy(e.id, true);
    clearCardErr(e.id);
    try {
      const r = await send(`/api/deleted-surveys/${e.id}`, "DELETE");
      if (!r.ok) {
        if (r.status === 404 || r.status === 409) await alreadyHandled(e, r.error);
        else setCardErr((m) => ({ ...m, [e.id]: r.error }));
        return;
      }
      setFlash({ text: `Survey ${e.householdId} removed for good.` });
      if (pinned?.id === e.id) setPinned(null);
      await load();
    } catch (err2) {
      setCardErr((m) => ({ ...m, [e.id]: (err2 as Error).message }));
    } finally {
      markBusy(e.id, false);
    }
  }

  const tabBtn = (key: BinTab, label: string) => (
    <button
      onClick={() => setTab(key)}
      className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === key ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <PageHeaderBroadcast title="Deleted surveys" subtitle="Surveys moved to the bin — restore them with their cases" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">
          A deleted survey keeps its cases, follow-ups and closures here until it is restored.
          {canPurge ? " Only you can remove one for good." : " Only the Director can remove one for good."}
        </p>
        <Link href={`${area}/surveys`} className="text-sm font-medium text-teal-600 hover:underline dark:text-teal-400">
          ← Surveys
        </Link>
      </div>

      {flash && (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${flash.warn ? "bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300" : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"}`}
        >
          {flash.text}
          {flash.href && (
            <>
              {" "}
              <Link href={flash.href} className="font-semibold underline">Open survey</Link>
            </>
          )}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {tabBtn("deleted", `In the bin${data ? ` · ${data.inBin.toLocaleString("en-IN")}` : ""}`)}
        {tabBtn("restored", "Restored")}
        <span className="ml-auto flex items-center gap-2">
          <a href={`/api/deleted-surveys/export?${exportQuery()}`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ Export Excel</a>
          <a href={`/api/deleted-surveys/export?${exportQuery()}&format=csv`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ CSV</a>
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Field label="Community">
          <select className={inputCls} value={settlement} onChange={(e) => setSettlement(e.target.value)}>
            <option value="">All</option>
            {settlements.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </Field>
        <div className="col-span-2">
          <Field label="Search">
            <input className={inputCls} value={qText} onChange={(e) => setQText(e.target.value)} placeholder="Household ID, head name, reason, who deleted…" />
          </Field>
        </div>
        {hasFilters && (
          <div className="flex items-end">
            <button onClick={clear} className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900">Clear filters</button>
          </div>
        )}
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}

      {loading && !data ? (
        <p className="text-sm text-zinc-400">Loading…</p>
      ) : entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 py-12 text-center text-sm text-zinc-500 dark:border-zinc-700">
          {hasFilters
            ? "No deleted surveys match these filters."
            : tab === "deleted"
            ? "The bin is empty."
            : "No survey has been restored yet."}
        </div>
      ) : (
        <ul className={`space-y-2 ${loading ? "opacity-60" : ""}`}>
          {entries.map((e) => (
            <li
              key={e.id}
              id={`bin-${e.id}`}
              className={`rounded-xl border bg-white p-4 dark:bg-zinc-950 ${e.id === openParam ? "border-teal-500 ring-2 ring-teal-500/30" : "border-zinc-200 dark:border-zinc-800"}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-zinc-900 dark:text-zinc-50">{e.headName || "—"}</span>
                <span className="text-xs text-zinc-400">{e.householdId}</span>
                <Badge value={e.surveyStatus} />
                {e.status === "restoring" && (
                  <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs font-medium text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                    Restore in progress
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-sm text-zinc-500">
                {communityLabel(e.settlementCode)}
                {e.mobiliserName ? ` · CM ${e.mobiliserName}` : ""}
                {` · surveyed ${formatDate(e.surveyCreatedAt)}`}
              </p>
              <p className="mt-2 text-xs text-zinc-500">
                Deleted {when(e.deletedAt)} by <span className="font-medium text-zinc-700 dark:text-zinc-200">{e.deletedBy}</span>
                {` (${ROLE_LABEL[e.deletedByRole] ?? e.deletedByRole})`}
              </p>
              <p className="mt-1 whitespace-pre-line text-sm text-zinc-700 dark:text-zinc-200">
                <span className="text-xs font-medium text-zinc-400">Reason: </span>
                {e.reason}
              </p>
              <p className="mt-1 text-xs font-medium text-indigo-700 dark:text-indigo-300">{countsLine(e.counts)}</p>
              {e.frappeId && (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                  Still in the funder’s system as <span className="font-semibold">{e.frappeId}</span>
                </p>
              )}
              {e.status === "restored" && e.restoredAt && (
                <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
                  Restored {when(e.restoredAt)}{e.restoredBy ? ` by ${e.restoredBy}` : ""}
                </p>
              )}
              {cardErr[e.id] && (
                <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{cardErr[e.id]}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {e.status !== "restored" ? (
                  <>
                    <button
                      onClick={() => restore(e)}
                      disabled={busy.has(e.id)}
                      className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                    >
                      {busy.has(e.id) ? "Working…" : "Restore"}
                    </button>
                    {canPurge && e.status === "deleted" && (
                      <button
                        onClick={() => purge(e)}
                        disabled={busy.has(e.id)}
                        className="rounded-lg border border-red-300 px-3.5 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/30"
                      >
                        Remove for good
                      </button>
                    )}
                  </>
                ) : (
                  <Link
                    href={`${area}/surveys/${e.surveyId}`}
                    className="rounded-lg border border-zinc-300 px-3.5 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-900"
                  >
                    Open survey
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {data && <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} busy={loading} onPage={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}
    </div>
  );
}
