"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, formatDate } from "@/lib/client";
import Pagination from "./Pagination";
import { Field, inputCls } from "./case-ui";
import { Icon } from "./icons";

/** The slice of a camp report this panel shows (MeetingRecordsClient's Rec fits it). */
export interface PanelCamp {
  id: string;
  meetingDate: string;
  settlementCode: string | null;
  communityName: string;
  typeLabel: string;
  topic: string;
  totalParticipants: number | null;
  attendanceFiles?: { key: string; url: string; name: string }[];
  attendanceLinks: string[];
  photoFiles?: { key: string; url: string; name: string }[];
  photoLinks: string[];
  remarks: string | null;
  stakeholderTypeLabel: string | null;
  stakeholderName: string | null;
  participantNotes: string | null;
}
interface Patient {
  id: string;
  campId: string | null;
  settlementCode: string | null;
  communityName: string;
  sourceSheet: string;
  serial: number;
  name: string;
  phone: string | null;
  age: number | null;
  sex: "M" | "F" | "Other" | null;
  highRisk: boolean | null;
  issue: string | null;
  xrayScreening: string | null;
  bp: string | null;
  completed: boolean;
  followUpRequired: boolean;
  caseClosed: boolean;
  note: string | null;
  history: { at: string; by: string; note: string }[];
}
interface Totals { patients: number; followUp: number; highRisk: number; closed: number; completed: number }
interface ListResp { patients: Patient[]; total: number; page: number; pageSize: number; pages: number; summary: Totals; sheets?: string[] }
interface CampOption { id: string; settlementCode: string | null; communityName: string; meetingDate: string }
interface FormState {
  name: string; phone: string; age: string; sex: string; highRisk: string; issue: string; xrayScreening: string; bp: string;
  completed: boolean; followUpRequired: boolean; caseClosed: boolean; note: string; campId: string;
}
const EMPTY: FormState = { name: "", phone: "", age: "", sex: "", highRisk: "", issue: "", xrayScreening: "", bp: "", completed: false, followUpRequired: false, caseClosed: false, note: "", campId: "" };
type Chip = "" | "followUp" | "highRisk" | "closed";
const SEX: Record<string, string> = { M: "Male", F: "Female", Other: "Other" };

const Pill = ({ on, tone, children }: { on: boolean; tone: string; children: React.ReactNode }) =>
  on ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{children}</span> : null;

/**
 * Everything about one camp in one place: the camp report on top, the people seen at it below.
 * With `camp` = null it lists the patients that are not attached to any camp yet (MIS / Director
 * attach them). MIS and Director add, edit, delete and download; the Programme Manager may edit;
 * a CM and the others read.
 */
export default function CampPatientsClient({ camp, staff, canManage, onClose, onChanged }: {
  camp: PanelCamp | null; staff: boolean; canManage: boolean; onClose: () => void; onChanged: () => void;
}) {
  const [page, setPage] = useState(1);
  const [qText, setQText] = useState("");
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<Chip>("");
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<{ id?: string; sameCommunity?: string | null; linked: boolean; values: FormState } | null>(null);
  const [camps, setCamps] = useState<CampOption[]>([]);
  const [attach, setAttach] = useState({ sheet: "", campId: "" });
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setQ(qText.trim()); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [qText]);
  useEffect(() => { setPage(1); }, [chip]);
  // Camps a patient can be moved / attached to.
  useEffect(() => {
    if (!canManage) return;
    apiFetch<{ records: CampOption[] }>("/api/meeting-records?kind=camp&pageSize=200").then((r) => setCamps(r.records)).catch(() => {});
  }, [canManage]);

  const query = useCallback(() => {
    const p = new URLSearchParams();
    if (camp) p.set("campId", camp.id); else p.set("unlinked", "1");
    if (q) p.set("q", q);
    if (chip === "followUp") p.set("followUp", "1");
    if (chip === "highRisk") p.set("highRisk", "1");
    if (chip === "closed") p.set("closed", "1");
    return p.toString();
  }, [camp, q, chip]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiFetch<ListResp>(`/api/camp-patients?${query()}&page=${page}&pageSize=200`));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [query, page]);
  useEffect(() => { load(); }, [load]);

  const changed = () => { load(); onChanged(); };
  const t = data?.summary;
  const canEdit = staff; // PM edits too; add / delete / move are MIS & Director (canManage)

  const openEdit = (p: Patient) => setForm({
    id: p.id, sameCommunity: p.campId ? p.settlementCode : null, linked: !!p.campId,
    values: {
      name: p.name, phone: p.phone ?? "", age: p.age == null ? "" : String(p.age), sex: p.sex ?? "",
      highRisk: p.highRisk == null ? "" : p.highRisk ? "yes" : "no", issue: p.issue ?? "", xrayScreening: p.xrayScreening ?? "", bp: p.bp ?? "",
      completed: p.completed, followUpRequired: p.followUpRequired, caseClosed: p.caseClosed, note: p.note ?? "", campId: p.campId ?? "",
    },
  });
  const del = async (p: Patient) => {
    if (!window.confirm("Delete this patient permanently?")) return;
    try { await apiFetch(`/api/camp-patients/${p.id}`, { method: "DELETE" }); setForm(null); setFlash("Patient deleted."); changed(); } catch (e) { setErr((e as Error).message); }
  };
  const attachAll = async () => {
    if (!attach.sheet || !attach.campId) return;
    if (!window.confirm(`Attach every unlinked patient of "${attach.sheet}" to this camp? They will take the camp's community.`)) return;
    try {
      const r = await apiFetch<{ attached: number }>("/api/camp-patients/attach", { method: "POST", body: JSON.stringify({ sourceSheet: attach.sheet, campId: attach.campId }) });
      setFlash(`${r.attached} patients attached.`);
      setAttach({ sheet: "", campId: "" });
      changed();
    } catch (e) { setErr((e as Error).message); }
  };

  const tile = (label: string, n: number | undefined, key: Chip, tone: string) => (
    <button key={label} onClick={() => key && setChip(chip === key ? "" : key)} className={`rounded-lg px-3 py-2 text-left ${tone} ${key && chip === key ? "ring-2 ring-zinc-900 dark:ring-zinc-100" : ""} ${key ? "" : "cursor-default"}`}>
      <span className="block text-lg font-bold tabular-nums">{n ?? "—"}</span>
      <span className="text-[11px] font-medium opacity-80">{label}</span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-40 print:hidden">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-5xl flex-col bg-white shadow-xl dark:bg-zinc-950">
        <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <p className="text-xs text-zinc-400">{camp ? formatDate(camp.meetingDate) : "Not attached to any camp"}</p>
            <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">{camp ? camp.communityName : "Unlinked patients"}</h2>
            <p className="text-sm text-zinc-500">{camp ? `${camp.typeLabel} camp · ${camp.totalParticipants ?? "—"} participants` : "Patients from the camp sheets whose camp report is not filed or not matched yet"}</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900" aria-label="Close"><Icon.close /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 text-sm">
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700 dark:bg-red-950/30 dark:text-red-300">{err}</p>}
          {flash && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">{flash}</p>}

          {camp && (
            <section className="space-y-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Camp report</p>
              {camp.stakeholderTypeLabel && <p className="font-medium text-indigo-700 dark:text-indigo-300">{camp.stakeholderTypeLabel}{camp.stakeholderName ? ` · ${camp.stakeholderName}` : ""}</p>}
              <p className="whitespace-pre-wrap text-zinc-800 dark:text-zinc-100">{camp.topic}</p>
              {camp.participantNotes && <p className="whitespace-pre-wrap text-xs text-zinc-500">Doctors / members: {camp.participantNotes}</p>}
              {camp.remarks && <p className="whitespace-pre-wrap text-xs text-zinc-500">Remarks: {camp.remarks}</p>}
              <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {(camp.attendanceFiles ?? []).map((f) => <a key={f.key} href={f.url} target="_blank" rel="noopener noreferrer" className="max-w-[14rem] truncate font-medium text-teal-600 underline dark:text-teal-400">Attendance: {f.name} ↗</a>)}
                {(camp.photoFiles ?? []).map((f) => <a key={f.key} href={f.url} target="_blank" rel="noopener noreferrer" className="max-w-[14rem] truncate font-medium text-teal-600 underline dark:text-teal-400">Group photo: {f.name} ↗</a>)}
                {camp.attendanceLinks.map((l, i) => <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="font-medium text-teal-600 underline dark:text-teal-400">Attendance photo {camp.attendanceLinks.length > 1 ? i + 1 : ""} ↗</a>)}
                {camp.photoLinks.map((l, i) => <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="font-medium text-teal-600 underline dark:text-teal-400">Group photo {camp.photoLinks.length > 1 ? i + 1 : ""} ↗</a>)}
                {!camp.attendanceLinks.length && !camp.photoLinks.length && !camp.attendanceFiles?.length && !camp.photoFiles?.length && <span className="font-semibold text-amber-600">No photo or attendance link</span>}
              </p>
            </section>
          )}

          {/* Totals strip — the whole camp, not changed by the search box */}
          <div className="flex flex-wrap items-stretch gap-2">
            {tile("Patients", t?.patients, "", "bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300")}
            {tile("Follow-up required", t?.followUp, "followUp", "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300")}
            {tile("High risk", t?.highRisk, "highRisk", "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300")}
            {tile("Case closed", t?.closed, "closed", "bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-200")}
            {staff && (data?.total ?? 0) > 0 && (
              <span className="ml-auto flex items-center gap-2 self-center">
                <a href={`/api/camp-patients/export?${query()}`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ Excel</a>
                <a href={`/api/camp-patients/export?${query()}&format=csv`} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">⬇ CSV</a>
              </span>
            )}
          </div>

          {/* Unlinked: attach a whole sheet to a camp */}
          {!camp && canManage && (data?.sheets?.length ?? 0) > 0 && (
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-dashed border-zinc-300 p-3 md:grid-cols-[1fr_1fr_auto] md:items-end dark:border-zinc-700">
              <Field label="Sheet"><select className={inputCls} value={attach.sheet} onChange={(e) => setAttach({ ...attach, sheet: e.target.value })}><option value="">Choose…</option>{data?.sheets?.map((s) => <option key={s} value={s}>{s}</option>)}</select></Field>
              <Field label="Attach all of it to camp"><select className={inputCls} value={attach.campId} onChange={(e) => setAttach({ ...attach, campId: e.target.value })}><option value="">Choose…</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.communityName} · {formatDate(c.meetingDate)}</option>)}</select></Field>
              <button onClick={attachAll} disabled={!attach.sheet || !attach.campId} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">Attach</button>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[14rem] flex-1"><Field label="Search"><input className={inputCls} value={qText} onChange={(e) => setQText(e.target.value)} placeholder="Name, phone, issue…" /></Field></div>
            {([["followUp", "Follow-up"], ["highRisk", "High risk"], ["closed", "Closed"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setChip(chip === k ? "" : k)} className={`rounded-lg px-3 py-2 text-xs font-medium ${chip === k ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300"}`}>{l}</button>
            ))}
            {(chip || q) && <button onClick={() => { setChip(""); setQText(""); setQ(""); }} className="rounded-lg border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">Clear</button>}
            {canManage && camp && <button onClick={() => setForm({ linked: true, values: { ...EMPTY, campId: camp.id } })} className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800">+ Add patient</button>}
          </div>

          {loading && !data ? (
            <p className="text-zinc-400">Loading…</p>
          ) : data && data.patients.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 py-10 text-center text-zinc-500 dark:border-zinc-700">
              {chip || q ? "No patients match." : camp ? "No patient details for this camp yet." : "No unlinked patients."}
            </div>
          ) : (
            <div className={`overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800 ${loading ? "opacity-60" : ""}`}>
              <table className="w-full min-w-[44rem] text-left text-sm">
                <thead className="bg-zinc-50 text-xs text-zinc-500 dark:bg-zinc-900">
                  <tr>
                    <th className="px-3 py-2">#</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Age</th><th className="px-3 py-2">Sex</th>
                    <th className="px-3 py-2">Phone</th><th className="px-3 py-2">Issue</th><th className="px-3 py-2">Status</th>
                    {!camp && <th className="px-3 py-2">Sheet</th>}
                  </tr>
                </thead>
                <tbody>
                  {data?.patients.map((p) => (
                    <tr key={p.id} onClick={canEdit ? () => openEdit(p) : undefined} className={`border-t border-zinc-100 dark:border-zinc-900 ${canEdit ? "cursor-pointer hover:bg-teal-50/50 dark:hover:bg-zinc-900" : ""}`}>
                      <td className="px-3 py-2 text-xs text-zinc-400">{p.serial}</td>
                      <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-50">{p.name}</td>
                      <td className="px-3 py-2 tabular-nums">{p.age ?? "—"}</td>
                      <td className="px-3 py-2">{p.sex ? SEX[p.sex] : "—"}</td>
                      <td className="px-3 py-2 tabular-nums">{p.phone ?? "—"}</td>
                      <td className="px-3 py-2">
                        {p.issue ?? "—"}
                        {p.bp && <span className="ml-1 text-xs text-zinc-400">BP {p.bp}</span>}
                        {p.xrayScreening && <span className="ml-1 text-xs text-zinc-400">X-ray: {p.xrayScreening}</span>}
                        {p.note && <span className="ml-1 text-xs text-zinc-400">({p.note})</span>}
                      </td>
                      <td className="px-3 py-2"><span className="flex flex-wrap gap-1">
                        <Pill on={p.highRisk === true} tone="bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300">High risk</Pill>
                        <Pill on={p.completed} tone="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">Completed</Pill>
                        <Pill on={p.followUpRequired} tone="bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Follow-up</Pill>
                        <Pill on={p.caseClosed} tone="bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">Closed</Pill>
                      </span></td>
                      {!camp && <td className="px-3 py-2 text-xs text-zinc-500">{p.sourceSheet}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data && <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} busy={loading} onPage={setPage} />}
        </div>
      </aside>

      {form && (
        <PatientForm
          id={form.id}
          initial={form.values}
          linked={form.linked}
          sameCommunity={form.sameCommunity ?? null}
          canManage={canManage}
          camps={camps}
          onDelete={form.id && canManage ? () => { const p = data?.patients.find((x) => x.id === form.id); if (p) del(p); } : undefined}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); setFlash(form.id ? "Saved." : "Patient added."); changed(); }}
        />
      )}
    </div>
  );
}

function PatientForm({ id, initial, linked, sameCommunity, canManage, camps, onDelete, onClose, onSaved }: {
  id?: string; initial: FormState; linked: boolean; sameCommunity: string | null; canManage: boolean; camps: CampOption[];
  onDelete?: () => void; onClose: () => void; onSaved: () => void;
}) {
  const [v, setV] = useState<FormState>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof FormState>(k: K, val: FormState[K]) => setV((p) => ({ ...p, [k]: val }));
  const moveTo = camps.filter((c) => (linked && id ? c.settlementCode === sameCommunity : true));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { campId, ...rest } = v;
    const all: Record<string, unknown> = { ...rest, highRisk: v.highRisk === "" ? "" : v.highRisk === "yes" };
    try {
      if (id) {
        // Send only what changed, so the history says exactly which fields were edited.
        const body: Record<string, unknown> = {};
        for (const k of Object.keys(rest) as (keyof typeof rest)[]) if (v[k] !== initial[k]) body[k] = all[k];
        if (canManage && campId && campId !== initial.campId) body.campId = campId;
        if (!Object.keys(body).length) throw new Error("Nothing changed");
        await apiFetch(`/api/camp-patients/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await apiFetch("/api/camp-patients", { method: "POST", body: JSON.stringify({ ...all, campId }) });
      }
      onSaved();
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <form onSubmit={submit} className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-white shadow-xl dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">{id ? "Edit patient" : "Add patient"}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900" aria-label="Close"><Icon.close /></button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-5">
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{err}</p>}
          <Field label="Name *"><input className={inputCls} value={v.name} onChange={(e) => set("name", e.target.value)} required maxLength={120} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Age"><input type="number" min={0} max={120} className={inputCls} value={v.age} onChange={(e) => set("age", e.target.value)} /></Field>
            <Field label="Sex"><select className={inputCls} value={v.sex} onChange={(e) => set("sex", e.target.value)}><option value="">—</option><option value="M">Male</option><option value="F">Female</option><option value="Other">Other</option></select></Field>
            <Field label="High risk"><select className={inputCls} value={v.highRisk} onChange={(e) => set("highRisk", e.target.value)}><option value="">—</option><option value="yes">Yes</option><option value="no">No</option></select></Field>
          </div>
          <Field label="Phone"><input className={inputCls} value={v.phone} onChange={(e) => set("phone", e.target.value)} maxLength={40} /></Field>
          <Field label="Issue"><input className={inputCls} value={v.issue} onChange={(e) => set("issue", e.target.value)} maxLength={300} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="X-Ray screening (TB)"><input className={inputCls} value={v.xrayScreening} onChange={(e) => set("xrayScreening", e.target.value)} maxLength={60} /></Field>
            <Field label="BP reading"><input className={inputCls} value={v.bp} onChange={(e) => set("bp", e.target.value)} maxLength={30} /></Field>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-zinc-700 dark:text-zinc-200">
            <label className="flex items-center gap-2"><input type="checkbox" checked={v.completed} onChange={(e) => set("completed", e.target.checked)} /> Completed</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={v.followUpRequired} onChange={(e) => set("followUpRequired", e.target.checked)} /> Follow-up required</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={v.caseClosed} onChange={(e) => set("caseClosed", e.target.checked)} /> Case closed</label>
          </div>
          <Field label="Note"><input className={inputCls} value={v.note} onChange={(e) => set("note", e.target.value)} maxLength={200} placeholder="e.g. Surgery done" /></Field>
          {id && canManage && (
            <Field label={linked ? "Camp (same community only)" : "Attach to camp"}>
              <select className={inputCls} value={v.campId} onChange={(e) => set("campId", e.target.value)}>
                {!linked && <option value="">Not attached</option>}
                {moveTo.map((c) => <option key={c.id} value={c.id}>{c.communityName} · {formatDate(c.meetingDate)}</option>)}
              </select>
            </Field>
          )}
        </div>
        <div className="flex gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">{busy ? "Saving…" : id ? "Save changes" : "Add patient"}</button>
          <button type="button" onClick={onClose} className="rounded-lg border border-zinc-300 px-4 py-2.5 text-sm font-medium dark:border-zinc-700">Cancel</button>
          {onDelete && <button type="button" onClick={onDelete} className="ml-auto rounded-lg border border-red-300 px-3.5 py-2 text-sm font-medium text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400">Delete</button>}
        </div>
      </form>
    </div>
  );
}
