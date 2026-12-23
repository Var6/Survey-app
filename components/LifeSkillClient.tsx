"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, formatDate } from "@/lib/client";
import { useSettlements } from "@/lib/useSettlements";
import { PageHeaderBroadcast } from "./PageHeader";
import Pagination from "./Pagination";
import { Field, inputCls } from "./case-ui";
import { EvidenceField, EvidenceView, type UploadedFile } from "./EvidenceField";
import { Icon } from "./icons";

interface Rec {
  id: string;
  reportDate: string;
  settlementCode: string;
  communityName: string;
  trainerName: string;
  participants: number;
  objectives: string;
  challenges: string | null;
  attendanceFiles: UploadedFile[];
  attendanceLinks: string[];
  photoFiles: UploadedFile[];
  photoLinks: string[];
  cmId: string;
  cmName: string;
  source: "app";
  submittedAt: string;
  history: { at: string; by: string; note: string }[];
}
interface ListResp {
  records: Rec[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  summary: { reports: number; participants: number; missingEvidence: number };
}
interface FormState {
  reportDate: string;
  settlementCode: string;
  cmId: string;
  trainerName: string;
  participants: string;
  objectives: string;
  challenges: string;
  attendanceFiles: UploadedFile[];
  attendanceLinks: string;
  photoFiles: UploadedFile[];
  photoLinks: string;
}
const EMPTY: FormState = {
  reportDate: "", settlementCode: "", cmId: "", trainerName: "", participants: "", objectives: "", challenges: "",
  attendanceFiles: [], attendanceLinks: "", photoFiles: [], photoLinks: "",
};
const todayStr = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const fromRec = (r: Rec): FormState => ({
  reportDate: r.reportDate, settlementCode: r.settlementCode, cmId: r.cmId, trainerName: r.trainerName,
  participants: String(r.participants), objectives: r.objectives, challenges: r.challenges ?? "",
  attendanceFiles: r.attendanceFiles, attendanceLinks: r.attendanceLinks.join("\n"),
  photoFiles: r.photoFiles, photoLinks: r.photoLinks.join("\n"),
});
const hasEvidence = (files: UploadedFile[], links: string[]) => files.length + links.length > 0;

/**
 * Life skill reports. A CM files and sees their own; MIS, Programme Manager
 * and Director see everything, can file for a mobiliser and correct any record.
 */
export default function LifeSkillClient({ mode, canDelete = false }: { mode: "cm" | "staff"; canDelete?: boolean }) {
  const staff = mode === "staff";
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const { settlements } = useSettlements(true);

  const [page, setPage] = useState(1);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [settlement, setSettlement] = useState("");
  const [cm, setCm] = useState("");
  const [missing, setMissing] = useState(false);
  const [qText, setQText] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [cms, setCms] = useState<{ id: string; name: string }[]>([]);
  const [open, setOpen] = useState<Rec | null>(null);
  const [form, setForm] = useState<{ id?: string; values: FormState } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    if (staff) apiFetch<{ cms: { id: string; name: string }[] }>("/api/cms").then((r) => setCms(r.cms)).catch(() => {});
  }, [staff]);
  useEffect(() => {
    const t = setTimeout(() => { setQ(qText.trim()); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [qText]);

  const filterQuery = useCallback(() => {
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (settlement) p.set("settlement", settlement);
    if (cm) p.set("cm", cm);
    if (missing) p.set("evidence", "missing");
    if (q) p.set("q", q);
    return p.toString();
  }, [from, to, settlement, cm, missing, q]);
  useEffect(() => { setPage(1); }, [from, to, settlement, cm, missing]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiFetch<ListResp>(`/api/life-skill?${filterQuery()}&page=${page}&pageSize=100`));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filterQuery, page]);
  useEffect(() => { load(); }, [load]);

  // Deep link from a notification: ?open=<id>
  const openParam = sp.get("open");
  useEffect(() => {
    if (!openParam) return;
    apiFetch<{ record: Rec }>(`/api/life-skill/${openParam}`).then((r) => setOpen(r.record)).catch((e) => setErr((e as Error).message));
  }, [openParam]);
  const closeDetail = () => {
    setOpen(null);
    if (sp.get("open")) router.replace(pathname, { scroll: false });
  };

  const hasFilters = !!(from || to || settlement || cm || missing || q);
  const clear = () => { setFrom(""); setTo(""); setSettlement(""); setCm(""); setMissing(false); setQText(""); setQ(""); };
  const s = data?.summary;

  return (
    <div className="space-y-4">
      <PageHeaderBroadcast title="Life skill reports" subtitle="Life skill training sessions in the communities" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">
          {staff ? "Every life skill report from the field — open one to correct it." : "आपकी भरी हुई रिपोर्टें · The reports you have filed."}
        </p>
        <button
          onClick={() => setForm({ values: { ...EMPTY, reportDate: todayStr() } })}
          className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
        >
          + {staff ? "Add report" : "रिपोर्ट भरें · Add report"}
        </button>
      </div>

      {flash && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">{flash}</p>}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        <Field label="From"><input type="date" className={inputCls} value={from} max={to || todayStr()} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" className={inputCls} value={to} min={from || undefined} max={todayStr()} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Community">
          <select className={inputCls} value={settlement} onChange={(e) => setSettlement(e.target.value)}>
            <option value="">All</option>
            {settlements.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </Field>
        {staff && (
          <Field label="Mobiliser">
            <select className={inputCls} value={cm} onChange={(e) => setCm(e.target.value)}>
              <option value="">All</option>
              {cms.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Search"><input className={inputCls} value={qText} onChange={(e) => setQText(e.target.value)} placeholder="Trainer, topics, challenges…" /></Field>
        <label className="flex items-end gap-2 pb-2 text-sm text-zinc-600 dark:text-zinc-300">
          <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />
          Missing photo / attendance
        </label>
        {hasFilters && (
          <div className="flex items-end">
            <button onClick={clear} className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900">Clear filters</button>
          </div>
        )}
      </div>

      {s && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-lg bg-teal-50 px-3 py-1.5 font-semibold text-teal-800 dark:bg-teal-950/40 dark:text-teal-300">{s.reports.toLocaleString("en-IN")} {s.reports === 1 ? "report" : "reports"}</span>
          <span className="rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">{s.participants.toLocaleString("en-IN")} participants</span>
          {s.missingEvidence > 0 && (
            <button onClick={() => setMissing(!missing)} className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              {s.missingEvidence} missing photo / attendance
            </button>
          )}
          {staff && s.reports > 0 && (
            <span className="ml-auto flex items-center gap-2">
              <a href={`/api/life-skill/export?${filterQuery()}`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ Excel</a>
              <a href={`/api/life-skill/export?${filterQuery()}&format=csv`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ CSV</a>
            </span>
          )}
        </div>
      )}

      {err && <p className="text-sm text-red-600">{err}</p>}

      {loading && !data ? (
        <p className="text-sm text-zinc-400">Loading…</p>
      ) : data && data.records.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 py-12 text-center text-sm text-zinc-500 dark:border-zinc-700">
          {hasFilters ? "No life skill reports match these filters." : staff ? "No life skill reports yet." : "अभी कोई रिपोर्ट नहीं · You have not filed any life skill report yet."}
        </div>
      ) : (
        <ul className={`space-y-2 ${loading ? "opacity-60" : ""}`}>
          {data?.records.map((r) => (
            <li key={r.id}>
              <button onClick={() => setOpen(r)} className="block w-full rounded-xl border border-zinc-200 bg-white p-4 text-left transition hover:border-teal-400 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-50">{r.communityName}</span>
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800 dark:bg-teal-950/40 dark:text-teal-300">{r.participants} participants</span>
                  <span className="text-xs text-zinc-400">{formatDate(r.reportDate)}</span>
                </div>
                <p className="mt-1 text-xs font-medium text-indigo-700 dark:text-indigo-300">Trainer: {r.trainerName}</p>
                <p className="mt-1.5 line-clamp-2 whitespace-pre-line text-sm text-zinc-600 dark:text-zinc-300">{r.objectives}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                  {staff && <span>{r.cmName}</span>}
                  <span className={hasEvidence(r.photoFiles, r.photoLinks) ? "" : "font-semibold text-amber-600"}>{hasEvidence(r.photoFiles, r.photoLinks) ? "photo ✓" : "no photo"}</span>
                  <span className={hasEvidence(r.attendanceFiles, r.attendanceLinks) ? "" : "font-semibold text-amber-600"}>{hasEvidence(r.attendanceFiles, r.attendanceLinks) ? "attendance ✓" : "no attendance sheet"}</span>
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}

      {data && <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} busy={loading} onPage={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}

      {open && (
        <Detail
          r={open}
          staff={staff}
          canDelete={canDelete}
          onClose={closeDetail}
          onEdit={() => { setForm({ id: open.id, values: fromRec(open) }); closeDetail(); }}
          onDeleted={() => { closeDetail(); setFlash("Report deleted."); load(); }}
        />
      )}

      {form && (
        <RecordForm
          id={form.id}
          initial={form.values}
          staff={staff}
          settlements={settlements}
          cms={cms}
          onClose={() => setForm(null)}
          onSaved={(rec) => {
            setForm(null);
            setFlash(form.id ? "Saved." : staff ? "Report added." : "रिपोर्ट जमा हो गई · Report submitted. MIS, PM and Director can see it.");
            if (form.id) setOpen(rec);
            load();
          }}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string | null }) {
  return value ? <div><p className="text-xs font-medium text-zinc-400">{label}</p><p className="whitespace-pre-wrap text-zinc-800 dark:text-zinc-100">{value}</p></div> : null;
}

function Detail({ r, staff, canDelete, onClose, onEdit, onDeleted }: { r: Rec; staff: boolean; canDelete: boolean; onClose: () => void; onEdit: () => void; onDeleted: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const del = async () => {
    if (!window.confirm("Delete this report permanently?")) return;
    try { await apiFetch(`/api/life-skill/${r.id}`, { method: "DELETE" }); onDeleted(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="fixed inset-0 z-40 print:hidden">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-lg flex-col bg-white shadow-xl dark:bg-zinc-950">
        <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <p className="text-xs text-zinc-400">{formatDate(r.reportDate)}</p>
            <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">{r.communityName}</h2>
            <p className="text-sm text-zinc-500">Mobiliser: {r.cmName}</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900" aria-label="Close"><Icon.close /></button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm">
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700 dark:bg-red-950/30 dark:text-red-300">{err}</p>}
          <Row label="Trainer / facilitator" value={r.trainerName} />
          <Row label="Total participants" value={String(r.participants)} />
          <Row label="Training objectives and topics covered" value={r.objectives} />
          <Row label="Challenges faced" value={r.challenges} />
          <EvidenceView label="Attendance sheet" files={r.attendanceFiles} links={r.attendanceLinks} />
          <EvidenceView label="Group photo" files={r.photoFiles} links={r.photoLinks} />
          <p className="text-xs text-zinc-400">Filed {formatDate(r.submittedAt)}</p>
          {staff && (
            <div className="flex flex-wrap gap-2">
              <button onClick={onEdit} className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800">Edit</button>
              {canDelete && <button onClick={del} className="rounded-lg border border-red-300 px-3.5 py-2 text-sm font-medium text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400">Delete</button>}
            </div>
          )}
          {r.history.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">History</p>
              <ul className="space-y-1 text-xs">{[...r.history].reverse().map((h, i) => (<li key={i}><span className="text-zinc-700 dark:text-zinc-200">{h.note}</span><span className="text-zinc-400"> · {formatDate(h.at)} · {h.by}</span></li>))}</ul>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function RecordForm({ id, initial, staff, settlements, cms, onClose, onSaved }: {
  id?: string; initial: FormState; staff: boolean; settlements: { code: string; label: string }[]; cms: { id: string; name: string }[];
  onClose: () => void; onSaved: (r: Rec) => void;
}) {
  const [v, setV] = useState<FormState>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof FormState>(k: K, val: FormState[K]) => setV((p) => ({ ...p, [k]: val }));
  const hi = !staff;
  const L = (hiText: string, en: string, req = false) => `${hi ? `${hiText} · ` : ""}${en}${req ? " *" : ""}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      // An edit sends only what changed, so the record's history names only those fields.
      const body: Partial<FormState> = id
        ? Object.fromEntries(Object.entries(v).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(initial[k as keyof FormState])))
        : v;
      const r = await apiFetch<{ record: Rec }>(id ? `/api/life-skill/${id}` : "/api/life-skill", { method: id ? "PATCH" : "POST", body: JSON.stringify(body) });
      onSaved(r.record);
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 print:hidden">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <form onSubmit={submit} className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-xl dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">{id ? "Edit life skill report" : hi ? "लाइफ स्किल रिपोर्ट · Life skill report" : "Add life skill report"}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900" aria-label="Close"><Icon.close /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{err}</p>}
          <div className="grid grid-cols-2 gap-3">
            <Field label={L("प्रशिक्षण की तारीख़", "Date", true)}><input type="date" className={inputCls} value={v.reportDate} max={todayStr()} onChange={(e) => set("reportDate", e.target.value)} required /></Field>
            <Field label={L("टोला", "Community / tola", true)}>
              <select className={inputCls} value={v.settlementCode} onChange={(e) => set("settlementCode", e.target.value)} required>
                <option value="">Choose…</option>
                {settlements.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            </Field>
          </div>
          {staff && (
            <Field label="Mobiliser *">
              <select className={inputCls} value={v.cmId} onChange={(e) => set("cmId", e.target.value)} required>
                <option value="">Choose…</option>
                {cms.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={L("प्रशिक्षक / सहयोगी का नाम", "Trainer / facilitator name", true)}><input className={inputCls} value={v.trainerName} onChange={(e) => set("trainerName", e.target.value)} maxLength={200} required /></Field>
            <Field label={L("कुल प्रतिभागी", "Total number of participants", true)}><input type="number" inputMode="numeric" min={0} className={inputCls} value={v.participants} onChange={(e) => set("participants", e.target.value)} required /></Field>
          </div>
          <Field label={L("प्रशिक्षण के उद्देश्य और विषय", "Training objectives and topics covered", true)}><textarea className={inputCls} rows={5} value={v.objectives} onChange={(e) => set("objectives", e.target.value)} required maxLength={8000} /></Field>
          <Field label={L("सामने आई चुनौतियाँ", "Challenges faced")}><textarea className={inputCls} rows={3} value={v.challenges} onChange={(e) => set("challenges", e.target.value)} maxLength={4000} /></Field>
          <EvidenceField label={L("उपस्थिति पत्रक की फ़ोटो", "Attendance sheet photo")} files={v.attendanceFiles} links={v.attendanceLinks} onFiles={(f) => set("attendanceFiles", f)} onLinks={(x) => set("attendanceLinks", x)} hi={hi} />
          <EvidenceField label={L("ग्रुप फ़ोटो", "Group photo")} files={v.photoFiles} links={v.photoLinks} onFiles={(f) => set("photoFiles", f)} onLinks={(x) => set("photoLinks", x)} hi={hi} />
          <p className="-mt-2 text-xs text-zinc-400">{hi ? "फ़ोटो या PDF चुनें, या Drive लिंक चिपकाएँ (‘Anyone with the link’)। · " : ""}Upload a photo or PDF (4 MB max for a PDF), or paste a Google Drive link shared with “Anyone with the link”.</p>
        </div>
        <div className="flex gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">{busy ? "Saving…" : id ? "Save changes" : hi ? "जमा करें · Submit" : "Add report"}</button>
          <button type="button" onClick={onClose} className="rounded-lg border border-zinc-300 px-4 py-2.5 text-sm font-medium dark:border-zinc-700">Cancel</button>
        </div>
      </form>
    </div>
  );
}
