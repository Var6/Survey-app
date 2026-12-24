import ExcelJS from "exceljs";
import { json, handleError, requireRoles } from "@/lib/api";
import { campPatientsCol, meetingRecordsCol } from "@/lib/models";
import { SEX_LABEL, buildPatientFilter } from "@/lib/camp-patients";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

const csvCell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
/** Excel treats a leading = + - @ as a formula too: neutralise it in the .xlsx the same way. */
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** Excel (default) or CSV of the patients matching the current filters (e.g. ?campId=…). */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildPatientFilter(user, p);
    const col = await campPatientsCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many patients for one file — narrow the filters." }, 413);
    const docs = await col.find(filter).sort({ communityName: 1, campRecordId: 1, sourceSheet: 1, serial: 1 }).toArray();

    const camps = new Map(
      (await (await meetingRecordsCol()).find({ _id: { $in: docs.map((d) => d.campRecordId).filter((x): x is NonNullable<typeof x> => !!x) } }, { projection: { meetingDate: 1, typeLabel: 1 } }).toArray()).map((c) => [String(c._id), c])
    );
    const yn = (b: boolean | undefined) => (b === undefined ? "" : b ? "Yes" : "No");
    const head = [
      "Camp date", "Community", "SI", "Name", "Phone", "Age", "Sex", "High risk", "Issue", "X-Ray screening (TB)", "BP",
      "Completed", "Follow-up required", "Case closed", "Note", "Source sheet",
    ];
    const rows = docs.map((d) => [
      (d.campRecordId && camps.get(String(d.campRecordId))?.meetingDate) || "Not linked to a camp",
      d.communityName, String(d.serial), d.name, d.phone || "", d.age === undefined ? "" : String(d.age), d.sex ? SEX_LABEL[d.sex] : "",
      yn(d.highRisk), d.issue || "", d.xrayScreening || "", d.bp || "", yn(d.completed), yn(d.followUpRequired), yn(d.caseClosed), d.note || "", d.sourceSheet,
    ]);
    const stamp = p.get("campId") ? `camp-${String(rows[0]?.[0] || "patients").replace(/[^0-9A-Za-z-]+/g, "-")}` : new Date().toISOString().slice(0, 10);
    const common = { "Cache-Control": "no-store", "X-Total-Rows": String(rows.length) };

    if (p.get("format") === "csv") {
      const csv = "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
      return new Response(csv, { headers: { ...common, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="camp-patients-${stamp}.csv"` } });
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Camp patients");
    const widths = [16, 24, 6, 28, 16, 6, 8, 10, 26, 14, 10, 11, 14, 11, 24, 26];
    ws.columns = head.map((h, i) => ({ header: h, key: String(i), width: widths[i] }));
    ws.getRow(1).font = { bold: true };
    rows.forEach((r) => (ws.addRow(r.map(safe)).alignment = { vertical: "top", wrapText: true }));
    const buf = await wb.xlsx.writeBuffer();
    return new Response(new Uint8Array(buf as ArrayBuffer), { headers: { ...common, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="camp-patients-${stamp}.xlsx"` } });
  } catch (e) {
    return handleError(e);
  }
}
