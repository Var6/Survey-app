import { ObjectId } from "mongodb";
import { HttpError } from "./api";
import type { ReportFile, UserDoc } from "./models";
import { usersCol } from "./models";
import { publicUrl } from "./r2";
import { clip } from "./schedule";
import { isDateStr } from "./time";

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Uploaded files a record points at. Each must be one this app stored under
 * "reports/" (the key) with exactly the URL the bucket serves it from, so a
 * record can never carry an arbitrary address.
 */
export function parseFiles(raw: unknown, label: string): ReportFile[] {
  if (raw === undefined || raw === null || raw === "") return [];
  if (!Array.isArray(raw)) throw new HttpError(400, `${label}: invalid file list`);
  if (raw.length > 12) throw new HttpError(400, `${label}: at most 12 files`);
  const seen = new Set<string>();
  const out: ReportFile[] = [];
  for (const f of raw) {
    const o = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
    const key = clip(o.key, 300);
    if (!/^reports\/[\w./-]+$/.test(key) || key.includes("..") || clip(o.url, 600) !== publicUrl(key)) {
      throw new HttpError(400, `${label}: an uploaded file is not valid — upload it again`);
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, url: publicUrl(key), name: clip(o.name, 120) || "file" });
  }
  return out;
}

/** One export cell: uploaded file URLs, then pasted links, one per line. */
export const evidenceCell = (files: { url: string }[] | undefined, links: string[] | undefined) =>
  [...(files || []).map((f) => f.url), ...(links || [])].join("\n");

/** Office roles may file for a CM: they pick the mobiliser. A CM always files as themselves. */
export async function resolveMobiliser(
  user: Pick<UserDoc, "_id" | "role" | "name">,
  cmId: unknown
): Promise<{ cmId: ObjectId; cmName: string }> {
  if (user.role === "cm") return { cmId: user._id as ObjectId, cmName: user.name };
  const id = clip(cmId, 40);
  if (!ObjectId.isValid(id)) throw new HttpError(400, "Choose the mobiliser");
  const cm = await (await usersCol()).findOne({ _id: new ObjectId(id), role: "cm" });
  if (!cm) throw new HttpError(400, "Choose the mobiliser");
  return { cmId: cm._id as ObjectId, cmName: cm.name };
}

export function checkReportDate(v: unknown, today: string, what: string): string {
  const d = clip(v, 10);
  if (!isDateStr(d)) throw new HttpError(400, `Choose the ${what} date`);
  if (d > today) throw new HttpError(400, `The ${what} date cannot be in the future`);
  return d;
}

/** The CSV-injection guard the exports share: a cell starting with = + - @ tab or CR is made inert. */
export const csvCell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
