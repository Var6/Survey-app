import ExcelJS from "exceljs";
import { json, handleError, requireRoles } from "@/lib/api";
import { groupMembersCol } from "@/lib/models";
import { buildGroupFilter, groupLabel, mobilizersByCommunity } from "@/lib/group-members";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

const csvCell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

/** Excel (default) or CSV of the group members matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const p = new URL(req.url).searchParams;
    const filter = await buildGroupFilter(user, p);
    const col = await groupMembersCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many members for one file — narrow the filters." }, 413);
    const docs = await col.find(filter).sort({ communityName: 1, group: 1, serial: 1, name: 1, _id: 1 }).toArray();
    const mob = await mobilizersByCommunity();

    const head = ["Group", "Community", "Tola as typed", "Name", "Mobile number", "Age", "Parent's name", "Mobilizer", "Remarks"];
    const rows = docs.map((d) => [
      groupLabel(d.group), d.communityName, d.tolaAsTyped || "", d.name, d.phone || "", d.age == null ? "" : String(d.age),
      d.parentName || "", (mob[d.settlementCode] ?? []).map((m) => m.name).join(", ") || "Not assigned", d.remarks || "",
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    const common = { "Cache-Control": "no-store", "X-Total-Rows": String(rows.length) };

    if (p.get("format") === "csv") {
      const csv = "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
      return new Response(csv, { headers: { ...common, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="group-details-${stamp}.csv"` } });
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Group details");
    const widths = [18, 26, 22, 26, 18, 8, 24, 24, 30];
    ws.columns = head.map((h, i) => ({ header: h, key: String(i), width: widths[i] }));
    ws.getRow(1).font = { bold: true };
    // Phones stay text so leading zeros and "+91" survive; a leading "=" etc. is stored as text by ExcelJS strings.
    rows.forEach((r) => ws.addRow(r.map((c) => (/^[=+\-@]/.test(c) ? `'${c}` : c))));
    const buf = await wb.xlsx.writeBuffer();
    return new Response(new Uint8Array(buf as ArrayBuffer), { headers: { ...common, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="group-details-${stamp}.xlsx"` } });
  } catch (e) {
    return handleError(e);
  }
}
