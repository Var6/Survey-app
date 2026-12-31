import { json, handleError, requireRoles } from "@/lib/api";
import { supportRecordsCol, type SupportRecordDoc } from "@/lib/models";
import { buildSupportFilter } from "@/lib/support/query";
import { REFERRALS, detailFields } from "@/lib/support/schema";
import { dayCell, exportResponse, fileUrls, istDateTime, linkLines, type ExportCell } from "@/lib/export";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

const VERIFICATION: Record<SupportRecordDoc["verification"], string> = {
  not_needed: "Not needed",
  pending: "Awaiting verification",
  verified: "Verified",
  rejected: "Sent back",
};
const LINK: Record<SupportRecordDoc["linkStatus"], string> = {
  linked: "Linked",
  suggested: "Needs confirming",
  unlinked: "Not linked",
};

/**
 * One column per referral-page question across every referral (Document
 * Support, Health, Legal Aid …), labelled as the form asks it. A question
 * several referrals share (e.g. "Age") is one column. Answers stored under a
 * key no form asks any more are appended, so nothing on a record is dropped.
 */
function detailColumns(docs: SupportRecordDoc[]): { key: string; header: string; yesno: boolean }[] {
  const out = new Map<string, { key: string; header: string; yesno: boolean }>();
  for (const r of REFERRALS) {
    for (const f of detailFields(r.key)) {
      if (!out.has(f.key)) out.set(f.key, { key: f.key, header: f.label, yesno: f.type === "yesno" });
    }
  }
  for (const d of docs) {
    for (const k of Object.keys(d.details || {})) {
      if (!out.has(k)) out.set(k, { key: k, header: k.replace(/_/g, " "), yesno: false });
    }
  }
  return [...out.values()];
}

/** Excel (default) or CSV of the support records matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildSupportFilter(user, p);
    const col = await supportRecordsCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many records for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort({ supportDate: -1, _id: -1 }).toArray();

    const details = detailColumns(docs);
    const detailCell = (d: SupportRecordDoc, c: (typeof details)[number]): string => {
      const v = d.details?.[c.key];
      if (v === undefined || v === null || v === "") return "";
      if (c.yesno) return v === "yes" ? "Yes" : v === "no" ? "No" : String(v);
      return String(v);
    };
    const head = [
      "Date", "Community", "Referral", "Beneficiary", "Phone", "Type of support",
      ...details.map((c) => c.header),
      "Status", "Verification", "Linked to a case", "Case", "Household", "Possible cases (to confirm)",
      "Uploaded photos", "Photo links", "Remarks", "Community Mobiliser", "Source", "Filed on (IST)",
    ];
    const rows: ExportCell[][] = docs.map((d) => [
      dayCell(d.supportDate), d.communityName, d.referralLabel, d.beneficiaryName, d.phone || "", (d.supportTypeLabels || []).join("\n"),
      ...details.map((c) => detailCell(d, c)),
      d.status === "complete" ? "Complete" : "Follow-up required",
      VERIFICATION[d.verification] ?? d.verification,
      LINK[d.linkStatus] ?? d.linkStatus,
      d.caseCode || "", d.householdId || "",
      d.linkStatus === "suggested" ? (d.suggestions || []).map((s) => `${s.caseCode} · ${s.householdId} · ${s.name}`).join("\n") : "",
      fileUrls(d.photoFiles), linkLines(d.photoLinks), d.remarks || "",
      d.cmName ? `${d.cmName}${d.cmInferred ? " (from community)" : ""}` : "",
      d.source === "import" ? "Google Sheet" : "App",
      istDateTime(d.submittedAt),
    ]);

    // A second sheet with the numbers a report needs: community × status.
    const by = new Map<string, { total: number; complete: number; followUp: number; verified: number; linked: number }>();
    for (const d of docs) {
      const a = by.get(d.communityName) || { total: 0, complete: 0, followUp: 0, verified: 0, linked: 0 };
      a.total++;
      if (d.status === "complete") a.complete++; else a.followUp++;
      if (d.verification === "verified") a.verified++;
      if (d.linkStatus === "linked") a.linked++;
      by.set(d.communityName, a);
    }
    const byReferral = new Map<string, number>();
    for (const d of docs) byReferral.set(d.referralLabel, (byReferral.get(d.referralLabel) ?? 0) + 1);

    const stamp = p.get("from") || p.get("to") ? `${p.get("from") || "start"}_to_${p.get("to") || "today"}` : new Date().toISOString().slice(0, 10);
    return exportResponse(
      [
        {
          sheet: "Support records",
          head,
          rows,
          widths: [12, 24, 16, 22, 13, 30, ...details.map(() => 20), 18, 18, 16, 11, 14, 30, 44, 44, 30, 24, 12, 17],
        },
        {
          sheet: "By community",
          head: ["Community", "Records", "Complete", "Follow-up required", "Verified", "Linked to a case"],
          rows: [...by.entries()].sort((a, b) => b[1].total - a[1].total).map(([k, v]) => [k, v.total, v.complete, v.followUp, v.verified, v.linked]),
          widths: [28, 12, 12, 20, 12, 16],
        },
        {
          sheet: "By referral",
          head: ["Referral", "Records"],
          rows: [...byReferral.entries()].sort((a, b) => b[1] - a[1]),
          widths: [24, 12],
        },
      ],
      { format: p.get("format"), filename: `support-records-${stamp}` }
    );
  } catch (e) {
    return handleError(e);
  }
}
