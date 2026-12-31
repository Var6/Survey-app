import ExcelJS from "exceljs";
import { csvCell } from "./report-files";
import { istToday } from "./time";

/**
 * One flat table as an Excel (default) or CSV download — the same shape as the
 * visit-report export: CSV cells are guarded against formula injection and the
 * file starts with a UTF-8 BOM so Excel keeps Hindi text; Excel cells are
 * written as plain values (never formulas).
 */
export type Cell = string | number | null | undefined;

export interface TableExport {
  head: string[];
  rows: Cell[][];
  /** Column widths for the Excel sheet, same order as `head`. Missing = 18. */
  widths?: number[];
  sheetName: string;
  /** File name without extension, e.g. "planned-meetings-upcoming-2026-12-31". */
  filename: string;
  format: "csv" | "xlsx";
}

const cellText = (v: Cell) => (v === null || v === undefined ? "" : String(v));

export async function tableResponse(t: TableExport): Promise<Response> {
  const common = { "Cache-Control": "no-store", "X-Total-Rows": String(t.rows.length) };
  const name = t.filename.replace(/[^0-9A-Za-z._-]+/g, "-");

  if (t.format === "csv") {
    const csv = "\uFEFF" + [t.head, ...t.rows].map((r) => r.map((v) => csvCell(cellText(v))).join(",")).join("\r\n") + "\r\n";
    return new Response(csv, {
      headers: { ...common, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` },
    });
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";
  const ws = wb.addWorksheet(t.sheetName.slice(0, 31));
  ws.columns = t.head.map((h, i) => ({ header: h, key: String(i), width: t.widths?.[i] ?? 18 }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  t.rows.forEach((r) => (ws.addRow(r.map((v) => (v === null || v === undefined ? "" : v))).alignment = { vertical: "top", wrapText: true }));
  const buf = await wb.xlsx.writeBuffer();
  return new Response(new Uint8Array(buf as ArrayBuffer), {
    headers: {
      ...common,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`,
    },
  });
}

/** `?format=csv` → csv, anything else → xlsx. */
export const exportFormat = (p: URLSearchParams): "csv" | "xlsx" => (p.get("format") === "csv" ? "csv" : "xlsx");

/** "2026-12-31 14:05" on the India clock; "" for a missing/invalid date. */
export function istStamp(d: Date | string | null | undefined): string {
  if (!d) return "";
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return "";
  return new Date(t + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
}

/** Today's India date for file names. */
export const fileDate = () => istToday();

/** "Yes" / "No" for a flag. */
export const yesNo = (v: unknown) => (v ? "Yes" : "No");

/** A schedule history as one cell: "2026-11-04 10:30 · note (by)" per line. */
export function historyCell(h: { at: Date | string; by: string; note: string }[] | undefined): string {
  return (h ?? []).map((x) => `${istStamp(x.at)} · ${x.note}${x.by ? ` (${x.by})` : ""}`).join("\n");
}

export const EXPORT_ROW_LIMIT = 20000;
