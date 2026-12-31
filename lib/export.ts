import ExcelJS from "exceljs";
import type {
  SurveyDoc,
  LedgerDoc,
  ExpenseDoc,
  ReportDoc,
  WeeklyReportDoc,
  MonthlyReportDoc,
  BudgetDoc,
  SettlementStatus,
  WeeklyActionPoint,
} from "./models";
import {
  BUDGET_CATEGORIES,
  budgetSummary,
  lineYearTotal,
  lineTotal,
  inflationRate,
} from "./budget";
import { SETTLEMENT_BY_CODE } from "./questionnaire/settlements";
import {
  allTopLevelFields,
  repeatGroups,
  sectionFields,
  isRepeat,
  type Field,
  type Section,
} from "./questionnaire";
import { monthKey, monthLabel } from "./monthly/month";
import { deadlineLabel } from "./monthly/deadline";
import { MONTHLY_VARIANTS, variantForAuthorRole, type MonthlyVariant } from "./monthly/variants";
import { WEEKLY_SECTIONS, CERTIFICATION as WEEKLY_CERTIFICATION } from "./weekly/schema";
import { DAILY_UPDATE_SECTIONS, REPORT_SECTIONS } from "./reports/schema";

/* ─── Shared helpers for every export (xlsx and CSV) ─────────────────────── */

/** One cell of an export table. Dates become real Excel dates in .xlsx and YYYY-MM-DD in CSV. */
export type ExportCell = string | number | Date | null | undefined;

/** One worksheet: header row, data rows, optional column widths. */
export interface ExportTable {
  sheet: string;
  head: string[];
  rows: ExportCell[][];
  widths?: number[];
  /** Wrap long text and multi-line cells (default true). */
  wrap?: boolean;
}

/** A leading = + - @ tab or CR would make a spreadsheet read the cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** The CSV-injection guard: quoted, and defanged if a spreadsheet would read it as a formula. */
export function csvSafeCell(v: string): string {
  return `"${(FORMULA_START.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
}

function cellText(v: ExportCell): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return String(v);
}

/** CSV text with a UTF-8 BOM (so Excel opens Hindi correctly) and the injection guard on every cell. */
export function tableToCsv(head: string[], rows: ExportCell[][]): string {
  const lines = [head, ...rows].map((r) => r.map((c) => csvSafeCell(cellText(c))).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

/** A workbook of one or more tables. Header row bold and frozen; Date cells shown as yyyy-mm-dd. */
export async function tablesToXlsx(tables: ExportTable[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";
  const used = new Set<string>();
  for (const t of tables) {
    // Excel: ≤31 characters, no []:*?/\ and unique (case-insensitive).
    let name = t.sheet.replace(/[[\]:*?/\\]/g, "-").slice(0, 31) || "Sheet";
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${t.sheet.slice(0, 27)} (${i})`;
    used.add(name.toLowerCase());
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = t.head.map((h, i) => ({ header: h, key: String(i), width: t.widths?.[i] ?? Math.min(Math.max(h.length + 2, 12), 40) }));
    ws.getRow(1).font = { bold: true };
    const wrap = t.wrap !== false;
    for (const r of t.rows) {
      const row = ws.addRow(r.map((c) => (c === null || c === undefined ? "" : c)));
      if (wrap) row.alignment = { vertical: "top", wrapText: true };
      row.eachCell((cell) => {
        if (cell.value instanceof Date) cell.numFmt = "yyyy-mm-dd";
        // Wide sheets stay one line per row, except cells that hold a list (one item per line).
        else if (!wrap && typeof cell.value === "string" && cell.value.includes("\n")) {
          cell.alignment = { vertical: "top", wrapText: true };
        }
      });
    }
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

/** "YYYY-MM-DD" (an India calendar day as stored) → a real Excel date; anything else is kept as typed. */
export function dayCell(s: string | null | undefined): ExportCell {
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : s;
}

/** "2026-11-04 17:13" on the India clock. */
export function istDateTime(d: Date | string | null | undefined): string {
  if (!d) return "";
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return "";
  return new Date(t + 330 * 60_000).toISOString().slice(0, 16).replace("T", " ");
}

/** Uploaded files' URLs, one per line. */
export const fileUrls = (files: { url: string }[] | undefined | null): string =>
  (files || []).map((f) => f.url).join("\n");

/** Pasted links (Google Drive …), one per line. */
export const linkLines = (links: string[] | undefined | null): string => (links || []).join("\n");

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The download response for an export: CSV when format=csv, else .xlsx. */
export async function exportResponse(
  tables: ExportTable[],
  opts: { format: string | null; filename: string; headers?: Record<string, string> }
): Promise<Response> {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Total-Rows": String(tables[0]?.rows.length ?? 0),
    ...opts.headers,
  };
  if (opts.format === "csv") {
    const t = tables[0];
    return new Response(tableToCsv(t.head, t.rows), {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${opts.filename}.csv"` },
    });
  }
  const buf = await tablesToXlsx(tables);
  return new Response(new Uint8Array(buf), {
    headers: { ...headers, "Content-Type": XLSX_TYPE, "Content-Disposition": `attachment; filename="${opts.filename}.xlsx"` },
  });
}

/** "householdsWeek" → "Households week". */
function humanKey(k: string): string {
  const s = k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function fmtDate(d: Date | undefined): string {
  return d ? d.toISOString().slice(0, 19).replace("T", " ") : "";
}

/** Finance workbook: a Statement sheet (ledger) + an Expenses sheet. */
export async function buildFinanceWorkbook(
  entries: LedgerDoc[],
  expenses: ExpenseDoc[],
  projectName: (id: string) => string
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";

  const stmt = wb.addWorksheet("Statement");
  stmt.columns = [
    { header: "Date", key: "date", width: 20 },
    { header: "Project", key: "project", width: 24 },
    { header: "Type", key: "type", width: 12 },
    { header: "Credit", key: "credit", width: 14 },
    { header: "Debit", key: "debit", width: 14 },
    { header: "Balance", key: "balance", width: 14 },
    { header: "Detail", key: "note", width: 40 },
  ];
  stmt.getRow(1).font = { bold: true };
  for (const e of entries) {
    const isCredit = e.type === "allocation";
    stmt.addRow({
      date: fmtDate(e.createdAt),
      project: projectName(String(e.projectId)),
      type: e.type,
      credit: isCredit ? e.amount : "",
      debit: isCredit ? "" : e.amount,
      balance: e.balanceAfter,
      note: e.note || "",
    });
  }

  const exp = wb.addWorksheet("Expenses");
  exp.columns = [
    { header: "Date", key: "date", width: 20 },
    { header: "Project", key: "project", width: 24 },
    { header: "Category", key: "category", width: 16 },
    { header: "Paid to", key: "paidTo", width: 20 },
    { header: "Amount", key: "amount", width: 14 },
    { header: "Description", key: "desc", width: 40 },
    { header: "Recorded by", key: "by", width: 20 },
  ];
  exp.getRow(1).font = { bold: true };
  for (const x of expenses) {
    exp.addRow({
      date: fmtDate(x.date),
      project: projectName(String(x.projectId)),
      category: x.category,
      paidTo: x.paidTo || "",
      amount: x.amount,
      desc: x.description || "",
      by: x.createdByName || "",
    });
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}


/**
 * English display value of an answer: option codes → English labels,
 * multi-select one choice per line, GPS as "lat, lng (±m)", numbers as numbers.
 * Free text (often Hindi) is kept exactly as typed.
 */
function enValue(field: Field, val: unknown, labelOf?: (code: string) => string): string | number {
  if (val === null || val === undefined || val === "") return "";
  // Community pickers store community codes: show the live community name.
  const isCommunity = !!labelOf && !!field.options?.length && field.options.every((o) => o.code in SETTLEMENT_BY_CODE);
  const label = (c: unknown) =>
    isCommunity ? labelOf!(String(c)) : field.options?.find((o) => o.code === String(c))?.en ?? String(c);
  if (Array.isArray(val)) return val.map(label).join("\n");
  if (field.type === "select") return label(val);
  if (field.type === "geopoint" || (typeof val === "object" && val && "lat" in val)) {
    const g = val as { lat?: unknown; lng?: unknown; accuracy?: unknown };
    if (typeof g.lat === "number" && typeof g.lng === "number") {
      const acc = typeof g.accuracy === "number" ? ` (±${Math.round(g.accuracy)} m)` : "";
      return `${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}${acc}`;
    }
  }
  if ((field.type === "integer" || field.type === "decimal") && val !== true && Number.isFinite(Number(val))) return Number(val);
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

/** Any stored value as one readable cell: uploaded files as their URLs, lists one per line. */
function flatCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) {
    // Uploaded files ({key,url,name}) export as their URLs, one per line.
    if (v.length && v.every((x) => x && typeof x === "object" && typeof (x as { url?: unknown }).url === "string")) {
      return v.map((x) => (x as { url: string }).url).join("\n");
    }
    return v.map((x) => (x && typeof x === "object" ? JSON.stringify(x) : String(x))).join("\n");
  }
  if (v instanceof Date) return istDateTime(v);
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** One export column, read from a source object. */
interface Col<T> {
  header: string;
  width: number;
  value: (src: T) => ExportCell;
}

const width = (h: string, max = 40) => Math.min(Math.max(h.length + 2, 14), max);

/** "Other — please specify" is stored next to the answer as `<name>_other` (SurveyForm otherSelected). */
const hasOtherText = (f: Field) =>
  (f.type === "select" || f.type === "multiselect") &&
  !/gender/.test(f.name) &&
  !!f.options?.some((o) => o.code === "other");

/** Columns for a list of questions: each answer, then its "other (specify)" text where the question has one. */
function fieldCols(fields: Field[], max = 40, labelOf?: (code: string) => string): Col<Record<string, unknown>>[] {
  const out: Col<Record<string, unknown>>[] = [];
  for (const f of fields) {
    out.push({ header: f.label.en, width: width(f.label.en, max), value: (src) => enValue(f, src[f.name], labelOf) });
    if (hasOtherText(f)) {
      const h = `${f.label.en} — other (specify)`;
      out.push({ header: h, width: 24, value: (src) => flatCell(src[`${f.name}_other`]) });
    }
  }
  return out;
}

/** Names a set of questions stores answers under (each answer and its "_other" text). */
const storedKeys = (fields: Field[]) => new Set(fields.flatMap((f) => [f.name, `${f.name}_other`]));

/**
 * Answers stored under a key no current question uses (a retired question,
 * a field added later) — appended so nothing on the record is left out.
 */
function extraCols(objs: Record<string, unknown>[], known: Set<string>): Col<Record<string, unknown>>[] {
  const keys = [...new Set(objs.flatMap((o) => Object.keys(o || {})))].filter((k) => !known.has(k)).sort();
  return keys.map((k) => ({ header: `Other answer: ${humanKey(k)}`, width: 24, value: (src) => flatCell(src[k]) }));
}

/** Same header twice in one sheet is confusing in a CSV and a pivot: number the repeats. */
function uniqueHeaders(heads: string[]): string[] {
  const seen = new Map<string, number>();
  return heads.map((h) => {
    const n = (seen.get(h) ?? 0) + 1;
    seen.set(h, n);
    return n === 1 ? h : `${h} (${n})`;
  });
}

function table<T>(sheet: string, cols: Col<T>[], items: T[], wrap = true): ExportTable {
  return {
    sheet,
    head: uniqueHeaders(cols.map((c) => c.header)),
    widths: cols.map((c) => c.width),
    rows: items.map((it) => cols.map((c) => c.value(it))),
    wrap,
  };
}

/** Doc key on SurveyDoc for each repeat group. */
const REPEAT_DOC_KEY: Record<string, keyof SurveyDoc> = {
  household_members: "members",
  children_0_3: "children_0_3",
  children_4_12: "children_4_12",
  youth_13_24: "youth_13_24",
};

/**
 * A member's age read the way the dashboard's database count reads it
 * ($convert to int): whole numbers, stored as numbers or text; anything else
 * counts as unknown — so these sheets and the dashboard always agree.
 */
function memberAge(m: Record<string, unknown>): number | null {
  const v = m.member_age;
  if (typeof v === "number" && Number.isFinite(v)) return v >= 0 ? Math.trunc(v) : null;
  if (typeof v === "string" && /^\s*\d+\s*$/.test(v)) return parseInt(v, 10);
  return null;
}

/** Child / youth sheets: the member-list questions that matter at each age. */
const AGE_BANDS: { sheet: string; lo: number; hi: number; fields: string[] }[] = [
  {
    sheet: "Children aged 0-3",
    lo: 0,
    hi: 3,
    fields: ["member_name", "member_age", "member_gender", "member_relation", "member_edu_under3",
      "member_preschool_status", "member_preschool_no_reason", "member_birth_certificate", "member_disability"],
  },
  {
    sheet: "Children aged 4-12",
    lo: 4,
    hi: 12,
    fields: ["member_name", "member_age", "member_gender", "member_relation", "member_preschool_status",
      "member_preschool_no_reason", "member_school_status_6_18", "member_current_class", "member_school_type",
      "member_dropout_last_class", "member_dropout_reason", "member_never_school_reason",
      "member_birth_certificate", "member_disability"],
  },
  {
    sheet: "Youth aged 13-24",
    lo: 13,
    hi: 24,
    fields: ["member_name", "member_age", "member_gender", "member_relation", "member_marital_status",
      "member_school_status_6_18", "member_current_class", "member_school_type", "member_dropout_last_class",
      "member_dropout_reason", "member_never_school_reason", "member_highest_qual_19_24", "member_studying_now",
      "member_current_course", "member_work_status", "member_birth_certificate", "member_disability"],
  },
];

/**
 * Household-level questionnaire sections that also get a worksheet of their
 * own, so these themes can be worked on without scrolling the wide Surveys
 * sheet. They stay in the Surveys sheet too — this is additive.
 * One row per surveyed household that answered anything in the section.
 */
const SECTION_SHEETS: { sheet: string; sectionId: string }[] = [
  { sheet: "Health", sectionId: "G" }, // Health access
  { sheet: "Pregnant", sectionId: "H" }, // Maternal health, pregnancy and ICDS
  { sheet: "Documents", sectionId: "F" }, // Documents and entitlements
];

/** Stored with the answers by the form itself (not questions): exported in named columns. */
const SURVEY_STAMP_KEYS = ["interview_start_time", "interview_end_time", "form_version"];
const SURVEY_COUNT_COLS: { key: string; header: string }[] = [
  { key: "num_children_0_3", header: "Children aged 0-3 (count from member list)" },
  { key: "num_children_4_12", header: "Children aged 4-12 (count from member list)" },
  { key: "num_youth_13_24", header: "Youth aged 13-24 (count from member list)" },
  { key: "num_women_15_49", header: "Women aged 15-49 (count from member list)" },
];

type SurveyRow = { survey: SurveyDoc; mobiliserName?: string };

/**
 * The Surveys sheet: one row per household with every questionnaire answer
 * (option labels in English, "other (specify)" text next to its question),
 * plus record details. Used by the Excel workbook and the CSV, so both carry
 * exactly the same columns.
 */
function surveyMainTable(rows: SurveyRow[], labelOf: (code: string) => string): ExportTable {
  const fields = allTopLevelFields().filter((f) => f.type !== "note");
  const data = (r: SurveyRow) => (r.survey.data || {}) as Record<string, unknown>;
  const known = new Set([...storedKeys(fields), ...SURVEY_STAMP_KEYS, ...SURVEY_COUNT_COLS.map((c) => c.key)]);
  const answerCols = fieldCols(fields, 40, labelOf);
  const cols: Col<SurveyRow>[] = [
    { header: "Household ID", width: 18, value: (r) => r.survey.householdId },
    { header: "Settlement", width: 20, value: (r) => labelOf(r.survey.settlementCode) },
    { header: "Mobiliser", width: 20, value: (r) => r.mobiliserName || "" },
    { header: "Mobiliser code", width: 14, value: (r) => r.survey.mobiliserCode || "" },
    { header: "Status", width: 12, value: (r) => r.survey.status },
    { header: "Frappe sync", width: 12, value: (r) => r.survey.sync?.status || "" },
    { header: "Frappe ID", width: 14, value: (r) => r.survey.sync?.frappeId || "" },
    { header: "Created (IST)", width: 17, value: (r) => istDateTime(r.survey.createdAt) },
    { header: "Submitted (IST)", width: 17, value: (r) => istDateTime(r.survey.submittedAt) },
    { header: "Interview start", width: 14, value: (r) => flatCell(data(r).interview_start_time) },
    { header: "Interview end", width: 14, value: (r) => flatCell(data(r).interview_end_time) },
    { header: "Form version", width: 12, value: (r) => r.survey.formVersion || flatCell(data(r).form_version) },
    { header: "Last edited (IST)", width: 17, value: (r) => istDateTime(r.survey.lastEditedAt) },
    { header: "Last edited by", width: 20, value: (r) => (r.survey.lastEditedBy ? r.survey.lastEditedBy.name : "") },
    { header: "Times edited", width: 10, value: (r) => r.survey.editCount ?? "" },
    {
      header: "Earlier household IDs",
      width: 22,
      value: (r) => (r.survey.previousHouseholdIds || []).map((p) => p.householdId).join("\n"),
    },
    ...answerCols.map((c) => ({ ...c, value: (r: SurveyRow) => c.value(data(r)) })),
    ...SURVEY_COUNT_COLS.map((c) => ({
      header: c.header,
      width: 16,
      value: (r: SurveyRow) => {
        const v = data(r)[c.key];
        return v === null || v === undefined || v === "" ? "" : Number.isFinite(Number(v)) ? Number(v) : String(v);
      },
    })),
    ...extraCols(rows.map(data), known).map((c) => ({ ...c, value: (r: SurveyRow) => c.value(data(r)) })),
  ];
  // Surveys without a gps_location answer still carry the device location.
  const gpsField = fields.find((f) => f.type === "geopoint");
  if (gpsField) {
    const i = cols.findIndex((c) => c.header === gpsField.label.en);
    if (i >= 0) cols[i] = { ...cols[i], value: (r) => enValue(gpsField, data(r)[gpsField.name] ?? r.survey.gps ?? "") };
  }
  return table("Surveys", cols, rows, false);
}

/**
 * CSV of the Surveys sheet: every questionnaire answer of every matching
 * household, one row each (member rows are in the Excel workbook only).
 */
export function buildSurveyCsv(rows: SurveyRow[], labels?: Record<string, string>): string {
  const labelOf = (code: string) => labels?.[code] || SETTLEMENT_BY_CODE[code]?.label || code;
  const t = surveyMainTable(rows, labelOf);
  return tableToCsv(t.head, t.rows);
}

/**
 * Full-questionnaire survey workbook. The app UI is Hindi-first, but the
 * export uses ENGLISH column headers and English option labels throughout;
 * typed answers (names, "other" text) stay exactly as entered, Hindi included.
 * Repeat groups (members / children / youth) get their own sheets keyed by
 * Household ID.
 */
export async function buildSurveyWorkbook(
  rows: SurveyRow[],
  /** Live community names; falls back to the seed list when not supplied. */
  labels?: Record<string, string>
): Promise<Buffer> {
  const labelOf = (code: string) =>
    labels?.[code] || SETTLEMENT_BY_CODE[code]?.label || code;
  const tables: ExportTable[] = [surveyMainTable(rows, labelOf)];

  // Every person sheet says whose household it is: Household ID, community
  // and mobiliser on each row, so a sheet can be filtered on its own.
  type Person = { survey: SurveyDoc; mobiliserName?: string; idx: number; m: Record<string, unknown> };
  const whoCols = (idxHeader = "Member no. (in household)"): Col<Person>[] => [
    { header: "Household ID", width: 18, value: (p) => p.survey.householdId },
    { header: "Community", width: 20, value: (p) => labelOf(p.survey.settlementCode) },
    { header: "Mobiliser", width: 20, value: (p) => p.mobiliserName || "" },
    { header: "Mobiliser code", width: 12, value: (p) => p.survey.mobiliserCode || "" },
    { header: idxHeader, width: 12, value: (p) => p.idx },
  ];
  const onPerson = (cols: Col<Record<string, unknown>>[]): Col<Person>[] =>
    cols.map((c) => ({ ...c, value: (p: Person) => c.value(p.m) }));
  const groups = repeatGroups().filter(isRepeat);
  const memberGroup = groups.find((g) => g.name === "household_members");
  const birthCertQ = allTopLevelFields().find((f) => f.name === "birth_cert_children");

  const people = (key: keyof SurveyDoc, src = rows): Person[] =>
    src.flatMap(({ survey, mobiliserName }) =>
      ((survey[key] as Record<string, unknown>[] | undefined) || []).map((m, i) => ({ survey, mobiliserName, idx: i + 1, m: m || {} }))
    );

  if (memberGroup) {
    const members = people("members");
    tables.push(
      table(
        memberGroup.label.en.slice(0, 28),
        [
          ...whoCols(),
          ...onPerson(fieldCols(memberGroup.fields, 36)),
          ...onPerson(extraCols(members.map((p) => p.m), storedKeys(memberGroup.fields))),
        ],
        members,
        false
      )
    );

    // Children and youth come from the member list by age — exactly the
    // people the dashboard counts (lib/dashboard/definitions countTargetGroups).
    const byName = new Map(memberGroup.fields.map((f) => [f.name, f]));
    for (const band of AGE_BANDS) {
      const bandFields = band.fields.map((n) => byName.get(n)).filter((f): f is Field => !!f);
      const inBand = members.filter((p) => {
        const a = memberAge(p.m);
        return a !== null && a >= band.lo && a <= band.hi;
      });
      tables.push(
        table(
          band.sheet,
          [
            ...whoCols(),
            ...onPerson(fieldCols(bandFields, 36)),
            {
              header: "Household: do the children have birth certificates?",
              width: 22,
              value: (p) => (birthCertQ ? enValue(birthCertQ, (p.survey.data || {}).birth_cert_children) : ""),
            },
          ],
          inBand,
          false
        )
      );
    }
  }

  // The separate child / youth forms of the first surveys (before every person
  // went into the member list) hold extra detail — immunisation, school name,
  // youth-group interest. Kept on their own tabs so nothing is lost.
  for (const group of groups) {
    const docKey = REPEAT_DOC_KEY[group.name];
    if (!docKey || docKey === "members") continue;
    const items = people(docKey);
    if (!items.length) continue;
    tables.push(
      table(
        `Old form - ${group.label.en}`.slice(0, 31),
        [
          ...whoCols("No. on old form"),
          ...onPerson(fieldCols(group.fields, 36)),
          ...onPerson(extraCols(items.map((p) => p.m), storedKeys(group.fields))),
        ],
        items,
        false
      )
    );
  }

  // Health / Pregnant / Documents — one sheet each, keyed by Household ID so
  // they join back to the Surveys sheet. Created even when empty, so the
  // workbook always has the same tabs.
  for (const { sheet, sectionId } of SECTION_SHEETS) {
    const secFields = sectionFields(sectionId);
    // Skip households that answered nothing in this section — the sheet
    // lists records, not one blank line per survey.
    const answered = rows.filter(({ survey }) => {
      const d = survey.data || {};
      return secFields.some((f) => {
        const v = d[f.name];
        return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);
      });
    });
    const data = (r: SurveyRow) => (r.survey.data || {}) as Record<string, unknown>;
    tables.push(
      table(
        sheet,
        [
          { header: "Household ID", width: 18, value: (r: SurveyRow) => r.survey.householdId },
          { header: "Settlement", width: 20, value: (r: SurveyRow) => labelOf(r.survey.settlementCode) },
          { header: "Mobiliser", width: 20, value: (r: SurveyRow) => r.mobiliserName || "" },
          {
            header: "Survey date",
            width: 14,
            value: (r: SurveyRow) => (data(r).survey_date as string) || istDateTime(r.survey.createdAt).slice(0, 10),
          },
          ...fieldCols(secFields, 40, labelOf).map((c) => ({ ...c, value: (r: SurveyRow) => c.value(data(r)) })),
        ],
        answered,
        false
      )
    );
  }

  return tablesToXlsx(tables);
}

/** Every answerable question of a set of sections. */
const sectionQuestions = (sections: Section[]): Field[] =>
  sections.flatMap((s) => s.items.filter((i): i is Field => !isRepeat(i) && i.type !== "note"));

/** Question columns of a report form, with uploaded-file columns next to questions that take uploads. */
function reportFieldCols(fields: Field[], labelOf: (code: string) => string): Col<Record<string, unknown>>[] {
  const out = fieldCols(fields, 40, labelOf);
  for (const f of fields) {
    if (!f.filesKey) continue;
    const key = f.filesKey;
    const at = out.findIndex((c) => c.header === f.label.en);
    out.splice(at + 1, 0, {
      header: `${f.label.en} — uploaded files`,
      width: 44,
      value: (src) => flatCell(src[key]),
    });
  }
  return out;
}

const knownReportKeys = (fields: Field[]) =>
  new Set([...storedKeys(fields), ...fields.flatMap((f) => (f.filesKey ? [f.filesKey] : []))]);

const ROLE_LABEL: Record<string, string> = {
  cm: "Community Mobiliser",
  mis: "MIS",
  programme_manager: "Programme Manager",
  director: "Director",
};

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  returned: "Returned",
};

const actionPointsCell = (aps: WeeklyActionPoint[] | undefined) =>
  (aps || [])
    .filter((a) => a && a.action)
    .map((a) => [a.action, a.owner && `owner: ${a.owner}`, a.due && `due: ${a.due}`].filter(Boolean).join(" — "))
    .join("\n");

/** Certification ticks as Yes / No, then any free-text comment the form stores with them. */
function certificationCols(cert: { key: string; label: string }[], docs: { certification?: Record<string, boolean | string> }[]): Col<{ certification?: Record<string, boolean | string> }>[] {
  const known = new Set(cert.map((c) => c.key));
  const extra = [...new Set(docs.flatMap((d) => Object.keys(d.certification || {})))].filter((k) => !known.has(k)).sort();
  return [
    ...cert.map((c) => ({
      header: `Certified: ${c.label}`,
      width: 18,
      value: (d: { certification?: Record<string, boolean | string> }) => {
        const v = d.certification?.[c.key];
        return v === undefined || v === "" ? "" : v === true ? "Yes" : v === false ? "No" : String(v);
      },
    })),
    ...extra.map((k) => ({
      header: k === "final_comment" ? "Certification: final comment" : `Certification: ${humanKey(k)}`,
      width: 30,
      value: (d: { certification?: Record<string, boolean | string> }) => flatCell(d.certification?.[k]),
    })),
  ];
}

const TRAFFIC = { green: "Green", amber: "Amber", red: "Red" } as const;

/** Settlement traffic-light table of weekly / monthly reports: one row per settlement per report. */
function settlementTable<D extends { reportId: string; pmName?: string; settlements?: SettlementStatus[] }>(
  docs: D[],
  period: { header: string; value: (d: D) => ExportCell },
  labelOf: (code: string) => string
): ExportTable {
  type R = { doc: D; s: SettlementStatus };
  const items: R[] = docs.flatMap((doc) => (doc.settlements || []).map((s) => ({ doc, s })));
  return table<R>("Settlement status", [
    { header: "Report ID", width: 18, value: (r) => r.doc.reportId },
    { header: "Author", width: 22, value: (r) => r.doc.pmName || "" },
    { header: period.header, width: 14, value: (r) => period.value(r.doc) },
    { header: "Settlement", width: 26, value: (r) => labelOf(r.s.code) },
    { header: "Status", width: 10, value: (r) => TRAFFIC[r.s.status] ?? r.s.status },
    { header: "Reason", width: 40, value: (r) => r.s.reason || "" },
    { header: "Corrective action", width: 40, value: (r) => r.s.corrective || "" },
  ], items);
}

/** The auto dashboard frozen in a weekly / monthly report: its single figures, one row per report. */
function dashboardTable(docs: { reportId: string; dashboard?: Record<string, unknown> }[]): ExportTable | null {
  const keys = [
    ...new Set(
      docs.flatMap((d) =>
        Object.entries(d.dashboard || {})
          .filter(([, v]) => typeof v === "number" || typeof v === "string")
          .map(([k]) => k)
      )
    ),
  ];
  if (!keys.length) return null;
  type D = (typeof docs)[number];
  return table<D>("Dashboard figures", [
    { header: "Report ID", width: 18, value: (d) => d.reportId },
    ...keys.map((k) => ({
      header: humanKey(k),
      width: Math.min(Math.max(k.length + 2, 12), 26),
      value: (d: D) => {
        const v = d.dashboard?.[k];
        return typeof v === "number" ? v : k === "computedAt" || k === "asOf" ? istDateTime(v as string) : flatCell(v);
      },
    })),
  ], docs);
}

/** Daily update reports (CM or PM) — one row per report, every question of the form. */
export async function buildDailyReportsWorkbook(
  rows: { report: ReportDoc; authorName?: string }[],
  /** Live community names; falls back to the seed list when not supplied. */
  labels?: Record<string, string>
): Promise<Buffer> {
  const labelOf = (code: string) => labels?.[code] || SETTLEMENT_BY_CODE[code]?.label || code;
  type R = (typeof rows)[number];
  const data = (r: R) => (r.report.data || {}) as Record<string, unknown>;
  const current = sectionQuestions(DAILY_UPDATE_SECTIONS);
  const currentNames = new Set(current.map((f) => f.name));
  // The first daily form (9 sections) — only its questions some report in the file answered.
  const legacy = sectionQuestions(REPORT_SECTIONS).filter(
    (f) => !currentNames.has(f.name) && rows.some((r) => data(r)[f.name] !== undefined && data(r)[f.name] !== "")
  );
  const known = new Set([...storedKeys(current), ...storedKeys(sectionQuestions(REPORT_SECTIONS)), "on_leave"]);
  const onData = (cols: Col<Record<string, unknown>>[]) => cols.map((c) => ({ ...c, value: (r: R) => c.value(data(r)) }));
  const cols: Col<R>[] = [
    { header: "Date", width: 12, value: (r) => r.report.periodDate },
    { header: "Name", width: 22, value: (r) => r.authorName || "" },
    { header: "Role", width: 18, value: (r) => ROLE_LABEL[r.report.authorRole || "cm"] ?? r.report.authorRole ?? "" },
    { header: "On leave", width: 9, value: (r) => (data(r).on_leave === true ? "Yes" : "") },
    {
      header: "Settlements",
      width: 28,
      value: (r) => {
        const v = data(r).settlements_worked;
        return Array.isArray(v) ? v.map((c) => labelOf(String(c))).join("\n") : flatCell(v);
      },
    },
    ...onData(fieldCols(current.filter((f) => f.name !== "settlements_worked"), 50, labelOf)),
    ...onData(fieldCols(legacy, 40, labelOf)),
    ...onData(extraCols(rows.map(data), known)),
    ...(rows.some((r) => r.report.notes) ? [{ header: "Notes", width: 40, value: (r: R) => r.report.notes || "" }] : []),
    { header: "Submitted at (IST)", width: 17, value: (r) => istDateTime(r.report.createdAt) },
  ];
  return tablesToXlsx([table("Daily reports", cols, rows)]);
}

/**
 * PM weekly reports — every question with its label (option codes as labels),
 * certification, Director review, then the settlement traffic-light table and
 * the dashboard figures on their own sheets.
 */
export async function buildWeeklyWorkbook(
  docs: WeeklyReportDoc[],
  opts: { userNames?: Record<string, string>; labels?: Record<string, string> } = {}
): Promise<Buffer> {
  const labelOf = (code: string) => opts.labels?.[code] || SETTLEMENT_BY_CODE[code]?.label || code;
  const nameOf = (id: unknown) => (id ? opts.userNames?.[String(id)] || "" : "");
  const questions = sectionQuestions(WEEKLY_SECTIONS);
  const data = (d: WeeklyReportDoc) => (d.data || {}) as Record<string, unknown>;
  const onData = (cols: Col<Record<string, unknown>>[]) =>
    cols.map((c) => ({ ...c, value: (d: WeeklyReportDoc) => c.value(data(d)) }));
  const cols: Col<WeeklyReportDoc>[] = [
    { header: "Report ID", width: 16, value: (d) => d.reportId },
    { header: "Programme Manager", width: 22, value: (d) => d.pmName || "" },
    { header: "Week start", width: 12, value: (d) => d.weekStart },
    { header: "Week end", width: 12, value: (d) => d.weekEnd },
    { header: "Status", width: 11, value: (d) => STATUS_LABEL[d.status] ?? d.status },
    { header: "Submitted at (IST)", width: 17, value: (d) => istDateTime(d.submittedAt) },
    { header: "Reviewed on (IST)", width: 17, value: (d) => istDateTime(d.reviewedAt) },
    { header: "Reviewed by", width: 20, value: (d) => nameOf(d.reviewedBy) },
    { header: "Director comments", width: 40, value: (d) => d.directorComments || "" },
    { header: "Director action points", width: 40, value: (d) => actionPointsCell(d.directorActionPoints) },
    ...onData(reportFieldCols(questions, labelOf)),
    ...certificationCols(WEEKLY_CERTIFICATION, docs),
    ...onData(extraCols(docs.map(data), knownReportKeys(questions))),
  ];
  const tables = [table("Weekly reports", cols, docs)];
  if (docs.some((d) => d.settlements?.length)) {
    tables.push(settlementTable(docs, { header: "Week start", value: (d) => d.weekStart }, labelOf));
  }
  const dash = dashboardTable(docs);
  if (dash) tables.push(dash);
  return tablesToXlsx(tables);
}

/**
 * Monthly reports (all authors). "Monthly reports" lists every report with its
 * review details; then one sheet per report kind (Programme Manager, CM, MIS)
 * with that form's questions as labelled columns, uploaded photos as URLs and
 * the certification; then the settlement traffic-lights and dashboard figures.
 */
export async function buildMonthlyWorkbook(
  docs: MonthlyReportDoc[],
  opts: { userNames?: Record<string, string>; labels?: Record<string, string> } = {}
): Promise<Buffer> {
  const labelOf = (code: string) => opts.labels?.[code] || SETTLEMENT_BY_CODE[code]?.label || code;
  const nameOf = (id: unknown) => (id ? opts.userNames?.[String(id)] || "" : "");
  type M = MonthlyReportDoc;
  const role = (d: M) => d.authorRole ?? "programme_manager";
  const month = (d: M) => monthLabel(monthKey(d.monthStart));
  const data = (d: M) => (d.data || {}) as Record<string, unknown>;

  const summary: Col<M>[] = [
    { header: "Report ID", width: 18, value: (d) => d.reportId },
    { header: "Month of work", width: 16, value: month },
    { header: "Author", width: 22, value: (d) => d.pmName || "" },
    { header: "Author role", width: 20, value: (d) => ROLE_LABEL[role(d)] ?? role(d) },
    // Month bounds are stored as UTC days, so the UTC date is the right one.
    { header: "Month start", width: 12, value: (d) => d.monthStart },
    { header: "Month end", width: 12, value: (d) => d.monthEnd },
    { header: "Status", width: 11, value: (d) => STATUS_LABEL[d.status] ?? d.status },
    { header: "Submitted at (IST)", width: 17, value: (d) => istDateTime(d.submittedAt) },
    // Reports filed before the deadline rule have none stored.
    { header: "Deadline", width: 16, value: (d) => (d.deadlineAt ? deadlineLabel(monthKey(d.monthStart)) : "") },
    { header: "Late", width: 7, value: (d) => (d.deadlineAt || d.late !== undefined ? (d.late ? "Yes" : "No") : "") },
    {
      header: "Last edited by",
      width: 22,
      value: (d) => (d.lastEditedBy ? `${d.lastEditedBy.name} (${ROLE_LABEL[d.lastEditedBy.role] ?? d.lastEditedBy.role})` : ""),
    },
    { header: "Last edited on (IST)", width: 17, value: (d) => istDateTime(d.lastEditedAt) },
    { header: "Times corrected by office", width: 10, value: (d) => d.editCount ?? "" },
    { header: "Reviewed on (IST)", width: 17, value: (d) => istDateTime(d.reviewedAt) },
    { header: "Reviewed by", width: 20, value: (d) => nameOf(d.reviewedBy) },
    { header: "Director comments", width: 40, value: (d) => d.directorComments || "" },
    { header: "Action points", width: 40, value: (d) => actionPointsCell(d.directorActionPoints) },
  ];
  const tables = [table("Monthly reports", summary, docs)];

  const sheetName: Record<string, string> = { pm: "PM monthly answers", cm: "CM monthly answers", mis: "MIS monthly answers" };
  for (const v of Object.values(MONTHLY_VARIANTS) as MonthlyVariant[]) {
    const mine = docs.filter((d) => variantForAuthorRole(d.authorRole).key === v.key);
    if (!mine.length) continue;
    const questions = sectionQuestions(v.sections);
    const onData = (cols: Col<Record<string, unknown>>[]) => cols.map((c) => ({ ...c, value: (d: M) => c.value(data(d)) }));
    tables.push(
      table(sheetName[v.key], [
        { header: "Report ID", width: 18, value: (d) => d.reportId },
        { header: "Month of work", width: 16, value: month },
        { header: "Author", width: 22, value: (d) => d.pmName || "" },
        { header: "Status", width: 11, value: (d) => STATUS_LABEL[d.status] ?? d.status },
        ...onData(reportFieldCols(questions, labelOf)),
        ...certificationCols(v.certification, mine),
        ...onData(extraCols(mine.map(data), knownReportKeys(questions))),
      ], mine)
    );
  }
  if (docs.some((d) => d.settlements?.length)) {
    tables.push(settlementTable(docs, { header: "Month of work", value: month }, labelOf));
  }
  const dash = dashboardTable(docs);
  if (dash) tables.push(dash);
  return tablesToXlsx(tables);
}

/** Programme budget — Summary sheet + per-line Budget sheet (funder format). */
export async function buildBudgetWorkbook(doc: BudgetDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";
  const years = doc.numYears || 1;
  const yearHeaders = Array.from({ length: years }, (_, i) => `Year ${i + 1}`);

  // ── Summary sheet ──
  const sum = wb.addWorksheet("Summary");
  sum.columns = [
    { header: "Budget Category", key: "cat", width: 36 },
    ...yearHeaders.map((h, i) => ({ header: h, key: `y${i}`, width: 14 })),
    { header: "Total", key: "total", width: 15 },
    { header: "%", key: "pct", width: 8 },
  ];
  sum.getRow(1).font = { bold: true };
  const s = budgetSummary(doc);
  // Group salary rows under one heading like the funder sheet.
  for (const row of s.rows) {
    const r: Record<string, unknown> = { cat: `${row.group} — ${row.label}`, total: row.total };
    row.perYear.forEach((v, i) => (r[`y${i}`] = v));
    r.pct = s.grandTotal ? `${Math.round((row.total / s.grandTotal) * 100)}%` : "0%";
    sum.addRow(r);
  }
  const totalRow: Record<string, unknown> = { cat: "TOTAL", total: s.grandTotal, pct: "100%" };
  s.perYear.forEach((v, i) => (totalRow[`y${i}`] = v));
  const tr = sum.addRow(totalRow);
  tr.font = { bold: true };

  // ── Budget detail sheet ──
  const det = wb.addWorksheet("Budget");
  const yearCols = yearHeaders.flatMap((h, i) => [
    { header: `${h} Units`, key: `u${i}`, width: 10 },
    { header: `${h} Unit cost`, key: `c${i}`, width: 12 },
    { header: `${h} % alloc`, key: `a${i}`, width: 9 },
    { header: `${h} Total`, key: `t${i}`, width: 14 },
  ]);
  det.columns = [
    { header: "Category", key: "cat", width: 26 },
    { header: "Description", key: "desc", width: 36 },
    { header: "Cost category", key: "cc", width: 14 },
    { header: "Inflation", key: "inf", width: 10 },
    { header: "Unit type", key: "ut", width: 10 },
    ...yearCols,
    { header: "Total", key: "total", width: 15 },
    { header: "Budget notes", key: "notes", width: 50 },
  ];
  det.getRow(1).font = { bold: true };
  const catLabel = new Map(BUDGET_CATEGORIES.map((c) => [c.key, c.label]));
  for (const line of doc.lines || []) {
    const row: Record<string, unknown> = {
      cat: catLabel.get(line.category) || line.category,
      desc: line.description,
      cc: line.costCategory || "",
      inf: `${inflationRate(doc, line.inflation)}%`,
      ut: line.unitType || "",
      total: lineTotal(doc, line),
      notes: line.notes || "",
    };
    for (let i = 0; i < years; i++) {
      const y = line.years[i];
      row[`u${i}`] = y?.units ?? 0;
      row[`c${i}`] = y?.unitCost ?? 0;
      row[`a${i}`] = `${y?.allocPct ?? 100}%`;
      row[`t${i}`] = lineYearTotal(doc, line, i);
    }
    det.addRow(row);
  }

  // ── Working sheet (cost break-up per programme expense) ──
  const workingLines = (doc.lines || []).filter(
    (l) =>
      l.working &&
      ((l.working.food || 0) +
        (l.working.accommodation || 0) +
        (l.working.resource || 0) +
        (l.working.iec || 0) +
        (l.working.others || 0) >
        0 ||
        l.working.assumptions)
  );
  if (workingLines.length > 0) {
    const wk = wb.addWorksheet("Working");
    wk.columns = [
      { header: "Program expense", key: "desc", width: 36 },
      { header: "Food", key: "food", width: 12 },
      { header: "Accomodation", key: "acc", width: 14 },
      { header: "Resource fee/ Consultant", key: "res", width: 20 },
      { header: "IEC", key: "iec", width: 12 },
      { header: "Others", key: "oth", width: 12 },
      { header: "Total", key: "total", width: 14 },
      { header: "Assumptions", key: "assumptions", width: 60 },
    ];
    wk.getRow(1).font = { bold: true };
    for (const l of workingLines) {
      const w = l.working!;
      wk.addRow({
        desc: l.description,
        food: w.food || 0,
        acc: w.accommodation || 0,
        res: w.resource || 0,
        iec: w.iec || 0,
        oth: w.others || 0,
        total:
          (w.food || 0) +
          (w.accommodation || 0) +
          (w.resource || 0) +
          (w.iec || 0) +
          (w.others || 0),
        assumptions: w.assumptions || "",
      });
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

