"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { useSettlements } from "@/lib/useSettlements";
import { PageHeaderBroadcast } from "./PageHeader";
import Pagination from "./Pagination";
import { Field, inputCls } from "./case-ui";
import { Icon } from "./icons";

type GroupKey = "women" | "youth_boys" | "youth_girls" | "children";
const GROUPS: { key: GroupKey; label: string; short: string; hi: string }[] = [
  { key: "women", label: "Women's group", short: "Women", hi: "महिला समूह" },
  { key: "youth_boys", label: "Youth boys' group", short: "Youth boys", hi: "युवा लड़के समूह" },
  { key: "youth_girls", label: "Youth girls' group", short: "Youth girls", hi: "युवा लड़कियाँ समूह" },
  { key: "children", label: "Children's group", short: "Children", hi: "बच्चों का समूह" },
];
const groupLabel = (k: string) => GROUPS.find((g) => g.key === k)?.label ?? k;

interface Member {
  id: string;
  group: GroupKey;
  settlementCode: string;
  communityName: string;
  tolaAsTyped: string | null;
  name: string;
  phone: string | null;
  age: number | null;
  parentName: string | null;
  remarks: string | null;
  mobilizerNames: string[];
  source: "app" | "import";
  history: { at: string; by: string; note: string }[];
  updatedAt: string;
}
interface StatusRow {
  code: string;
  label: string;
  counts: Record<GroupKey, number>;
  exists: Record<GroupKey, boolean>;
  mobilizerNames: string[];
}
interface ListResp {
  members: Member[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  summary: {
    total: number;
    byGroup: { key: GroupKey; label: string; members: number }[];
    byCommunity: { code: string; label: string; members: number }[];
  };
  status: StatusRow[];
}
interface FormState {
  group: GroupKey | "";
  settlementCode: string;
  name: string;
  phone: string;
  age: string;
  parentName: string;
  remarks: string;
}
const EMPTY: FormState = { group: "", settlementCode: "", name: "", phone: "", age: "", parentName: "", remarks: "" };
const fromMember = (m: Member): FormState => ({
  group: m.group, settlementCode: m.settlementCode, name: m.name, phone: m.phone ?? "",
  age: m.age == null ? "" : String(m.age), parentName: m.parentName ?? "", remarks: m.remarks ?? "",
});

/**
 * Community group details — the "Group Data" workbook. The strip at the top is the
 * Group Status sheet (which groups each community has); below it, the member lists.
 * MIS / Director add, edit and delete; the Programme Manager edits; a CM only reads
 * the communities assigned to them. The mobilizer column is read from the CMs
 * assigned to each community — it is not typed in.
 */
export default function GroupMembersClient({
  mode,
  canAdd = false,
  canEdit = false,
  canDelete = false,
}: {
  mode: "cm" | "staff";
  canAdd?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
}) {
  const staff = mode === "staff";
  const { settlements } = useSettlements(true);

  const [page, setPage] = useState(1);
  const [community, setCommunity] = useState("");
  const [mobilizer, setMobilizer] = useState("");
  const [group, setGroup] = useState("");
  const [qText, setQText] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [cms, setCms] = useState<{ id: string; name: string }[]>([]);
  const [form, setForm] = useState<{ id?: string; values: FormState } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [moveGroup, setMoveGroup] = useState("");
  const [moveCommunity, setMoveCommunity] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (staff) apiFetch<{ cms: { id: string; name: string }[] }>("/api/cms").then((r) => setCms(r.cms)).catch(() => {});
  }, [staff]);

  const filterQuery = useCallback(() => {
    const p = new URLSearchParams();
    if (community) p.set("community", community);
    if (mobilizer) p.set("mobilizer", mobilizer);
    if (group) p.set("group", group);
    if (q) p.set("q", q);
    return p.toString();
  }, [community, mobilizer, group, q]);
  useEffect(() => { setPage(1); }, [community, mobilizer, group, q]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiFetch<ListResp>(`/api/group-members?${filterQuery()}&page=${page}&pageSize=100`));
      setErr(null);
      setPicked(new Set());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filterQuery, page]);
  useEffect(() => { load(); }, [load]);

  const hasFilters = !!(community || mobilizer || group || q);
  const clear = () => { setCommunity(""); setMobilizer(""); setGroup(""); setQText(""); setQ(""); };
  const search = () => setQ(qText.trim());
  const showChild = group === "" || group === "children";
  const bulk = canDelete;

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const rows = data?.members ?? [];
  const allPicked = rows.length > 0 && rows.every((m) => picked.has(m.id));

  const runBulk = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setErr(null);
    try {
      await apiFetch("/api/group-members/bulk", { method: "POST", body: JSON.stringify({ ids: [...picked], ...body }) });
      setFlash(done); setMoveGroup(""); setMoveCommunity("");
      await load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const del = async (m: Member) => {
    if (!window.confirm(`Delete ${m.name} from the ${groupLabel(m.group)} of ${m.communityName}?`)) return;
    try { await apiFetch(`/api/group-members/${m.id}`, { method: "DELETE" }); setFlash("Member deleted."); load(); } catch (e) { setErr((e as Error).message); }
  };

  const s = data?.summary;
  const status = data?.status ?? [];

  return (
    <div className="space-y-4">
      <PageHeaderBroadcast title="Group details" subtitle="Women's, youth and children's groups of each community" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">
          {staff ? "Who is in each community's groups — filter, then add, correct or remove members." : "आपके टोलों के समूह · The groups in your communities (read only)."}
        </p>
        {canAdd && (
          <button
            onClick={() => setForm({ values: { ...EMPTY, group: (group as GroupKey) || "", settlementCode: community } })}
            className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            + Add member
          </button>
        )}
      </div>

      {flash && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">{flash}</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}

      {/* Group Status — which groups each community has, with member counts. Click a cell to filter. */}
      {status.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
                <th className="px-3 py-2 font-semibold">Group status · tola</th>
                {GROUPS.map((g) => (
                  <th key={g.key} className="px-3 py-2 text-center font-semibold">
                    <button onClick={() => setGroup(group === g.key ? "" : g.key)} className={`rounded px-1.5 py-0.5 uppercase ${group === g.key ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "hover:bg-zinc-100 dark:hover:bg-zinc-900"}`}>{g.short}</button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {status.map((r) => (
                <tr key={r.code} className={`border-b border-zinc-100 last:border-0 dark:border-zinc-900 ${community === r.code ? "bg-teal-50/60 dark:bg-teal-950/20" : ""}`}>
                  <td className="px-3 py-1.5">
                    <button onClick={() => setCommunity(community === r.code ? "" : r.code)} className="text-left font-medium text-zinc-800 hover:text-teal-700 dark:text-zinc-100">{r.label}</button>
                  </td>
                  {GROUPS.map((g) => {
                    const on = r.exists[g.key];
                    const active = community === r.code && group === g.key;
                    return (
                      <td key={g.key} className="px-3 py-1.5 text-center">
                        <button
                          onClick={() => { setCommunity(r.code); setGroup(g.key); }}
                          disabled={!on}
                          title={on ? `${r.label} · ${g.label}` : "No such group"}
                          className={`min-w-[3.5rem] rounded-md px-2 py-0.5 text-xs font-semibold ${active ? "bg-teal-700 text-white" : on ? "bg-teal-50 text-teal-800 hover:bg-teal-100 dark:bg-teal-950/40 dark:text-teal-300" : "text-zinc-300 dark:text-zinc-700"}`}
                        >
                          {on ? `✓ ${r.counts[g.key]}` : "—"}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Filters */}
      <form onSubmit={(e) => { e.preventDefault(); search(); }} className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        {staff && (
          <Field label="Community name">
            <select className={inputCls} value={community} onChange={(e) => setCommunity(e.target.value)}>
              <option value="">All</option>
              {settlements.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </Field>
        )}
        {staff && (
          <Field label="Mobilizer name">
            <select className={inputCls} value={mobilizer} onChange={(e) => setMobilizer(e.target.value)}>
              <option value="">All</option>
              {cms.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        {!staff && (
          <Field label="Community name">
            <select className={inputCls} value={community} onChange={(e) => setCommunity(e.target.value)}>
              <option value="">All mine</option>
              {status.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </Field>
        )}
        <Field label="Group name">
          <select className={inputCls} value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">All groups</option>
            {GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
          </select>
        </Field>
        <div className="col-span-2 md:col-span-2">
          <Field label="Search name">
            <input className={inputCls} value={qText} onChange={(e) => setQText(e.target.value)} placeholder="Name, mobile number or parent's name" />
          </Field>
        </div>
        <div className="flex items-end gap-2">
          <button type="submit" className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800">Search</button>
          {(hasFilters || qText) && (
            <button type="button" onClick={clear} className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900">Clear</button>
          )}
        </div>
      </form>

      {s && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-lg bg-teal-50 px-3 py-1.5 font-semibold text-teal-800 dark:bg-teal-950/40 dark:text-teal-300">{s.total.toLocaleString("en-IN")} {s.total === 1 ? "member" : "members"}</span>
          {s.byGroup.map((g) => (
            <button key={g.key} onClick={() => setGroup(group === g.key ? "" : g.key)} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${group === g.key ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300"}`}>
              {g.label} <span className="opacity-60">{g.members}</span>
            </button>
          ))}
          {s.total > 0 && (
            <span className="ml-auto flex items-center gap-2">
              <a href={`/api/group-members/export?${filterQuery()}`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ Excel</a>
              <a href={`/api/group-members/export?${filterQuery()}&format=csv`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ CSV</a>
            </span>
          )}
        </div>
      )}

      {bulk && picked.size > 0 && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-teal-300 bg-teal-50 p-3 text-sm dark:border-teal-900 dark:bg-teal-950/30">
          <span className="pb-2 font-semibold text-teal-900 dark:text-teal-200">{picked.size} selected</span>
          <Field label="Move to group">
            <select className={inputCls} value={moveGroup} onChange={(e) => setMoveGroup(e.target.value)}>
              <option value="">— keep —</option>
              {GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </select>
          </Field>
          <Field label="Move to community">
            <select className={inputCls} value={moveCommunity} onChange={(e) => setMoveCommunity(e.target.value)}>
              <option value="">— keep —</option>
              {settlements.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </Field>
          <button
            disabled={busy || (!moveGroup && !moveCommunity)}
            onClick={() => runBulk({ action: "move", group: moveGroup || undefined, settlementCode: moveCommunity || undefined }, "Selected members moved.")}
            className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >Move</button>
          <button
            disabled={busy}
            onClick={() => { if (window.confirm(`Delete ${picked.size} selected members permanently?`)) runBulk({ action: "delete" }, "Selected members deleted."); }}
            className="rounded-lg border border-red-300 px-3.5 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-400"
          >Delete selected</button>
          <button onClick={() => setPicked(new Set())} className="rounded-lg px-3 py-2 text-sm text-zinc-600 hover:bg-white/60 dark:text-zinc-300">Unselect</button>
        </div>
      )}

      {loading && !data ? (
        <p className="text-sm text-zinc-400">Loading…</p>
      ) : data && rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 py-12 text-center text-sm text-zinc-500 dark:border-zinc-700">
          {hasFilters ? "No members match these filters." : staff ? "No group members yet." : "No group members in your communities yet."}
        </div>
      ) : (
        <div className={`overflow-x-auto rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 ${loading ? "opacity-60" : ""}`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
                {bulk && (
                  <th className="w-8 px-3 py-2">
                    <input type="checkbox" aria-label="Select all on this page" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((m) => m.id)))} />
                  </th>
                )}
                <th className="px-3 py-2 font-semibold">Name</th>
                <th className="px-3 py-2 font-semibold">Tola / community</th>
                <th className="px-3 py-2 font-semibold">Mobile</th>
                {showChild && <th className="px-3 py-2 font-semibold">Age</th>}
                {showChild && <th className="px-3 py-2 font-semibold">Parent&apos;s name</th>}
                <th className="px-3 py-2 font-semibold">Group</th>
                <th className="px-3 py-2 font-semibold">Mobilizer</th>
                {(canEdit || canDelete) && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                  {bulk && <td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${m.name}`} checked={picked.has(m.id)} onChange={() => toggle(m.id)} /></td>}
                  <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-50">{m.name}</td>
                  <td className="px-3 py-2 text-zinc-700 dark:text-zinc-200">{m.communityName}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-zinc-700 dark:text-zinc-200">{m.phone ?? <span className="text-zinc-300">—</span>}</td>
                  {showChild && <td className="px-3 py-2 text-zinc-700 dark:text-zinc-200">{m.age ?? <span className="text-zinc-300">—</span>}</td>}
                  {showChild && <td className="px-3 py-2 text-zinc-700 dark:text-zinc-200">{m.parentName ?? <span className="text-zinc-300">—</span>}</td>}
                  <td className="px-3 py-2"><span className="whitespace-nowrap rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800 dark:bg-teal-950/40 dark:text-teal-300">{groupLabel(m.group)}</span></td>
                  <td className="px-3 py-2 text-zinc-700 dark:text-zinc-200">{m.mobilizerNames.length ? m.mobilizerNames.join(", ") : <span className="text-amber-600">Not assigned</span>}</td>
                  {(canEdit || canDelete) && (
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      {canEdit && <button onClick={() => setForm({ id: m.id, values: fromMember(m) })} className="rounded-md px-2 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/40">Edit</button>}
                      {canDelete && <button onClick={() => del(m)} className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30">Delete</button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} busy={loading} onPage={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}

      {form && (
        <MemberForm
          id={form.id}
          initial={form.values}
          settlements={settlements}
          onClose={() => setForm(null)}
          onSaved={() => { setFlash(form.id ? "Saved." : "Member added."); setForm(null); load(); }}
        />
      )}
    </div>
  );
}

function MemberForm({ id, initial, settlements, onClose, onSaved }: {
  id?: string; initial: FormState; settlements: { code: string; label: string }[]; onClose: () => void; onSaved: () => void;
}) {
  const [v, setV] = useState<FormState>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof FormState>(k: K, val: FormState[K]) => setV((p) => ({ ...p, [k]: val }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      await apiFetch(id ? `/api/group-members/${id}` : "/api/group-members", { method: id ? "PATCH" : "POST", body: JSON.stringify(v) });
      onSaved();
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 print:hidden">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <form onSubmit={submit} className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-white shadow-xl dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">{id ? "Edit member" : "Add member"}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900" aria-label="Close"><Icon.close /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{err}</p>}
          <Field label="Group *">
            <div className="grid grid-cols-2 gap-2">
              {GROUPS.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  onClick={() => set("group", g.key)}
                  className={`rounded-lg border px-2 py-2.5 text-sm font-medium ${v.group === g.key ? "border-teal-700 bg-teal-700 text-white" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-900"}`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Tola / community *">
            <select className={inputCls} value={v.settlementCode} onChange={(e) => set("settlementCode", e.target.value)} required>
              <option value="">Choose…</option>
              {settlements.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Name *"><input className={inputCls} value={v.name} onChange={(e) => set("name", e.target.value)} required maxLength={120} /></Field>
          <Field label="Mobile number"><input className={inputCls} type="tel" value={v.phone} onChange={(e) => set("phone", e.target.value)} maxLength={40} /></Field>
          {v.group === "children" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Age"><input className={inputCls} type="number" min={0} max={25} value={v.age} onChange={(e) => set("age", e.target.value)} /></Field>
              <Field label="Parent's name"><input className={inputCls} value={v.parentName} onChange={(e) => set("parentName", e.target.value)} maxLength={120} /></Field>
            </div>
          )}
          <Field label="Remarks"><textarea className={inputCls} rows={2} value={v.remarks} onChange={(e) => set("remarks", e.target.value)} maxLength={1000} /></Field>
          <p className="text-xs text-zinc-400">The mobilizer is the CM assigned to the community — change it under Users.</p>
        </div>
        <div className="flex gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <button type="submit" disabled={busy || !v.group} className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">{busy ? "Saving…" : id ? "Save changes" : "Add member"}</button>
          <button type="button" onClick={onClose} className="rounded-lg border border-zinc-300 px-4 py-2.5 text-sm font-medium dark:border-zinc-700">Cancel</button>
        </div>
      </form>
    </div>
  );
}
