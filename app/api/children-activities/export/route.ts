import ExcelJS from "exceljs";
import { json, handleError, requireRoles } from "@/lib/api";
import { childrenActivitiesCol } from "@/lib/models";
import { csvCell } from "@/lib/report-files";
import { buildActivityFilter } from "@/lib/children-activities";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

/** Excel (default) or CSV of the children's activities matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildActivityFilter(user, p);
    const col = await childrenActivitiesCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many records for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort({ activityDate: -1, _id: -1 }).toArray();

    const when = (d: (typeof docs)[number]) =>
      new Date(d.submittedAt.getTime() + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
    const links = (files: { url: string }[] | undefined, ls: string[] | undefined) =>
      [...(files || []).map((f) => f.url), ...(ls || [])].join("\n");
    const head = [
      "Date of activity", "Community", "Mobiliser", "Child's name", "Child's age", "Parent's name", "Phone",
      "Group photo", "Attendance sheet", "Remarks", "Filed on",
    ];
    const rows = docs.map((d) => [
      d.activityDate, d.communityName, d.cmName, d.childName || "", d.childAge == null ? "" : String(d.childAge), d.parentName || "", d.phone || "",
      links(d.photoFiles, d.photoLinks), links(d.attendanceFiles, d.attendanceLinks), d.remarks || "", when(d),
    ]);
    const stamp = p.get("from") || p.get("to") ? `${p.get("from") || "start"}_to_${p.get("to") || "today"}` : new Date().toISOString().slice(0, 10);
    const common = { "Cache-Control": "no-store", "X-Total-Rows": String(rows.length) };

    if (p.get("format") === "csv") {
      const csv = "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
      return new Response(csv, { headers: { ...common, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="children-activities-${stamp}.csv"` } });
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Children's activities");
    const widths = [14, 22, 22, 22, 10, 22, 16, 44, 44, 40, 18];
    ws.columns = head.map((h, i) => ({ header: h, key: String(i), width: widths[i] }));
    ws.getRow(1).font = { bold: true };
    rows.forEach((r) => (ws.addRow(r).alignment = { vertical: "top", wrapText: true }));
    const buf = await wb.xlsx.writeBuffer();
    return new Response(new Uint8Array(buf as ArrayBuffer), { headers: { ...common, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="children-activities-${stamp}.xlsx"` } });
  } catch (e) {
    return handleError(e);
  }
}
