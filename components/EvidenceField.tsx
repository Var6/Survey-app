"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { uploadReportFile } from "@/lib/image";
import { Field, inputCls } from "./case-ui";

export interface UploadedFile {
  key: string;
  url: string;
  name: string;
}

const isPdf = (f: UploadedFile) => /\.pdf$/i.test(f.name) || /\.pdf$/i.test(f.key);

const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};
/** Uploading needs the network; links can still be pasted offline. */
const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

/**
 * A photo / attendance sheet: pick image or PDF files to upload, and/or paste
 * Google Drive links (one per line). Both end up on the record.
 * `onBusy` tells the form an upload is running (so it can hold the submit).
 * Offline, the upload button is disabled with a note; links still work.
 */
export function EvidenceField({ label, files, links, onFiles, onLinks, onBusy, hi }: {
  label: string;
  files: UploadedFile[];
  links: string;
  onFiles: (f: UploadedFile[]) => void;
  onLinks: (v: string) => void;
  onBusy?: (busy: boolean) => void;
  hi: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const online = useOnline();

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    onBusy?.(true);
    setErr(null);
    try {
      const added: UploadedFile[] = [];
      for (const f of Array.from(list).slice(0, 12 - files.length)) added.push(await uploadReportFile(f));
      onFiles([...files, ...added].slice(0, 12));
    } catch (e) {
      setErr(`${hi ? "अपलोड नहीं हुआ · " : ""}Upload failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (ref.current) ref.current.value = "";
    }
  };

  return (
    <Field label={label}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {files.map((f) => (
            <span key={f.key} className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 p-1 pr-2 text-xs dark:border-zinc-800 dark:bg-zinc-900">
              {isPdf(f) ? (
                <span className="flex h-10 w-10 items-center justify-center rounded bg-red-100 text-[10px] font-bold text-red-700">PDF</span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.url} alt="" className="h-10 w-10 rounded object-cover" />
              )}
              <a href={f.url} target="_blank" rel="noopener noreferrer" className="max-w-[9rem] truncate text-teal-700 underline dark:text-teal-400">{f.name}</a>
              <button type="button" onClick={() => onFiles(files.filter((x) => x.key !== f.key))} className="text-zinc-400 hover:text-red-600" aria-label="Remove file">×</button>
            </span>
          ))}
          <button
            type="button"
            disabled={busy || !online || files.length >= 12}
            onClick={() => ref.current?.click()}
            className="rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            {busy ? "…" : `+ ${hi ? "फ़ाइल अपलोड · " : ""}Upload photo / PDF`}
          </button>
          <input ref={ref} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => pick(e.target.files)} />
        </div>
        {!online && <p className="text-xs text-amber-700 dark:text-amber-400">{hi ? "इंटरनेट नहीं है — फ़ाइल अपलोड के लिए नेटवर्क चाहिए। · " : ""}You are offline — uploading needs the internet. You can paste Drive links, or upload once you are back online.</p>}
        {err && <p className="text-xs text-red-600">{err}</p>}
        <textarea className={inputCls} rows={2} value={links} onChange={(e) => onLinks(e.target.value)} placeholder={`${hi ? "या Drive लिंक · " : ""}Or paste Google Drive link(s) — one per line`} />
      </div>
    </Field>
  );
}

/** Uploaded files and pasted links of one evidence field, for the detail panel. */
export function EvidenceView({ label, files, links }: { label: string; files: UploadedFile[]; links: string[] }) {
  return (
    <div>
      <p className="text-xs font-medium text-zinc-400">{label}</p>
      {files.length + links.length === 0 ? (
        <p className="text-sm font-semibold text-amber-600">Not added</p>
      ) : (
        <div className="mt-1 space-y-2">
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((f) => (
                <a key={f.key} href={f.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 rounded-lg border border-zinc-200 p-1 pr-2 text-xs text-teal-700 hover:border-teal-400 dark:border-zinc-800 dark:text-teal-400">
                  {isPdf(f) ? (
                    <span className="flex h-12 w-12 items-center justify-center rounded bg-red-100 text-[10px] font-bold text-red-700">PDF</span>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.url} alt="" className="h-12 w-12 rounded object-cover" />
                  )}
                  <span className="max-w-[9rem] truncate underline">{f.name} ↗</span>
                </a>
              ))}
            </div>
          )}
          {links.length > 0 && (
            <ul className="space-y-1">
              {links.map((l, i) => (
                <li key={l}><a href={l} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-teal-600 underline dark:text-teal-400">Open link {links.length > 1 ? i + 1 : ""} ↗</a></li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
