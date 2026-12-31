import ExcelJS from "exceljs";
import { ObjectId } from "mongodb";
import { json } from "@/lib/api";
import type { UserDoc } from "@/lib/models";
import { casesCol, usersCol } from "@/lib/models";
import { csvCell } from "@/lib/report-files";
import { settlementLabels } from "@/lib/settlements";
import { istDateTimeLabel, istToday } from "@/lib/time";
import { MODULES, MODULE_LIST, type CaseModule } from "@/lib/cases/modules";
import { SEGMENT_BY_KEY } from "@/lib/cases/segments";
import { buildCaseFilter, listCases, parseCaseQuery, parsePaging } from "@/lib/cases/query";
import {
  buildExportItems,
  caseGroupKey,
  commonColumns,
  moduleGroups,
  describeFilters,
  detailsText,
  moduleColumns,
  type CaseColumn,
  type CaseExportItem,
} from "./export-rows";

const MAX_ROWS = 20000;

/**
 * Excel (default) or CSV of every case matching the case screen's filters —
 * all pages, in the screen's order. Takes exactly the list API's query string
 * and builds the filter with the same buildCaseFilter, so the file always
 * holds the rows the screen counts. Used by app/api/cases/export/route.ts.
 */
export async function caseExportResponse(
  user: Pick<UserDoc, "_id" | "role">,
  p: URLSearchParams
): Promise<Response> {
  const q = parseCaseQuery(p);
  const { sort, dir } = parsePaging(p);
  const filter = await buildCaseFilter(user, q);

  const total = await (await casesCol()).countDocuments(filter);
  if (total > MAX_ROWS) return json({ error: "Too many cases for one file — narrow the filters." }, 413);
  const { docs } = await listCases(filter, { page: 1, pageSize: Math.max(total, 1), sort, dir });

  const labels = await settlementLabels();
  const items = await buildExportItems(docs, labels);
  const today = istToday();
  const common = commonColumns(today);

  // A single module gets its own fields as columns. Several modules: the
  // CSV carries every present module's columns (prefixed), the workbook an
  // overview sheet plus one sheet per module.
  const present = MODULE_LIST.map((m) => m.key).filter((k) => items.some((r) => r.c.module === k));
  const modules: CaseModule[] = q.module ? [q.module as CaseModule] : present;
  const multi = modules.length > 1;

  // e.g. cases-education-dropout-2026-12-31 · cases-all-modules-open-and-closed-2026-12-31
  // (open cases, the screen's default, are not spelled out)
  const stamp = [
    q.module ?? (q.segment ? SEGMENT_BY_KEY[q.segment].module : "all-modules"),
    (q.segment ?? q.subcategory ?? "").replace(/_/g, "-"),
    q.status === "open" ? "" : q.status === "all" ? "open-and-closed" : q.status,
    today,
  ]
    .filter(Boolean)
    .join("-")
    .replace(/[^\w-]/g, "_");
  const headers = { "Cache-Control": "no-store", "X-Total-Rows": String(items.length) };

  if (p.get("format") === "csv") {
    const cols = [...common, ...modules.flatMap((m) => moduleColumns(m, multi))];
    const lines = [cols.map((c) => c.header), ...items.map((r) => cols.map((c) => String(c.get(r))))];
    const csv = "\uFEFF" + lines.map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n";
    return new Response(csv, {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="cases-${stamp}.csv"`,
      },
    });
  }

  const wb = new ExcelJS.Workbook();
  const sheet = (name: string, cols: CaseColumn[], rows: CaseExportItem[]) => {
    const ws = wb.addWorksheet(name.replace(/[\\/?*[\]:]/g, "-").slice(0, 31), {
      views: [{ state: "frozen", xSplit: 1, ySplit: 1 }],
    });
    ws.columns = cols.map((c, i) => ({ header: c.header, key: String(i), width: c.width }));
    ws.getRow(1).font = { bold: true };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    for (const r of rows) ws.addRow(cols.map((c) => c.get(r))).alignment = { vertical: "top", wrapText: true };
  };

  if (multi) {
    sheet("All cases", [...common, { header: "Case details", width: 60, get: (r) => detailsText(r) }], items);
    for (const m of modules) {
      sheet(MODULES[m].short, [...common, ...moduleColumns(m)], items.filter((r) => r.c.module === m));
    }
  } else if (!modules[0]) {
    sheet("Cases", common, items);
  } else {
    const m = modules[0];
    const cols = [...common, ...moduleColumns(m)];
    // A whole module (no group or case type chosen): the full list, then
    // one sheet per group — Education: Out of school, Dropout, In school…
    if (q.module && !q.segment && !q.subcategory) {
      sheet("All", cols, items);
      for (const g of moduleGroups(m)) {
        const rows = items.filter((r) => caseGroupKey(r.c) === g.key);
        if (rows.length || g.segment) sheet(g.sheet, cols, rows);
      }
    } else {
      const seg = q.segment ? moduleGroups(m).find((g) => g.key === q.segment) : undefined;
      sheet(seg?.sheet ?? MODULES[m].short, cols, items);
    }
  }

  // What the file holds, so a printed or forwarded copy explains itself.
  let cmName: string | undefined;
  if (q.cm && ObjectId.isValid(q.cm)) {
    cmName = (await (await usersCol()).findOne({ _id: new ObjectId(q.cm) }, { projection: { name: 1 } }))?.name;
  }
  const about = wb.addWorksheet("About this file");
  about.getColumn(1).width = 26;
  about.getColumn(2).width = 60;
  about.addRow(["Exported on", istDateTimeLabel(new Date())]);
  about.addRow(["Cases in this file", items.length]);
  for (const [k, v] of describeFilters(p, labels, cmName)) about.addRow([k, v]);
  about.getColumn(1).font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  return new Response(new Uint8Array(buf as ArrayBuffer), {
    headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="cases-${stamp}.xlsx"`,
    },
  });
}
