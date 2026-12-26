import ExcelJS from "exceljs";
import type {
  SurveyDoc,
  LedgerDoc,
  ExpenseDoc,
  ReportDoc,
  WeeklyReportDoc,
  MonthlyReportDoc,
  BudgetDoc,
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
} from "./questionnaire";
import { monthKey, monthLabel } from "./monthly/month";
import { deadlineLabel } from "./monthly/deadline";

function fmtDate(d: Date | undefined): string {
  return d ? d.toISOString().slice(0, 19).replace("T", " ") : "";
}

/** "2026-11-04 17:13:05" on the India clock (monthly sheet). */
function fmtDateIst(d: Date | undefined): string {
  if (!d) return "";
  return new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 19).replace("T", " ");
}

const MONTHLY_AUTHOR_ROLE: Record<string, string> = {
  cm: "Community Mobiliser",
  mis: "MIS",
  programme_manager: "Programme Manager",
  director: "Director",
};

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

/** English display value: option codes → English labels; arrays joined. */
function enValue(field: Field, val: unknown): string | number {
  if (val === null || val === undefined || val === "") return "";
  if (Array.isArray(val)) {
    return val
      .map((c) => field.options?.find((o) => o.code === String(c))?.en ?? String(c))
      .join(", ");
  }
  if (field.type === "select") {
    return field.options?.find((o) => o.code === String(val))?.en ?? String(val);
  }
  if (field.type === "integer" && Number.isFinite(Number(val))) return Number(val);
  return String(val);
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

/**
 * Full-questionnaire survey workbook. The app UI is Hindi-first, but the
 * export uses ENGLISH column headers and English option labels throughout.
 * Repeat groups (members / children / youth) get their own sheets keyed by
 * Household ID.
 */
export async function buildSurveyWorkbook(
  rows: { survey: SurveyDoc; mobiliserName?: string }[],
  /** Live community names; falls back to the seed list when not supplied. */
  labels?: Record<string, string>
): Promise<Buffer> {
  const labelOf = (code: string) =>
    labels?.[code] || SETTLEMENT_BY_CODE[code]?.label || code;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";

  const fields = allTopLevelFields().filter((f) => f.type !== "note");
  const ws = wb.addWorksheet("Surveys");
  ws.columns = [
    { header: "Household ID", key: "hh", width: 18 },
    { header: "Settlement", key: "settlement", width: 20 },
    { header: "Mobiliser", key: "mob", width: 20 },
    { header: "Mobiliser code", key: "mobcode", width: 14 },
    { header: "Status", key: "status", width: 12 },
    { header: "Frappe sync", key: "sync", width: 12 },
    { header: "Frappe ID", key: "frappe", width: 14 },
    { header: "Created", key: "created", width: 20 },
    { header: "Interview start", key: "int_start", width: 14 },
    { header: "Interview end", key: "int_end", width: 14 },
    ...fields.map((f) => ({
      header: f.label.en,
      key: f.name,
      width: Math.min(Math.max(f.label.en.length + 2, 14), 40),
    })),
  ];
  ws.getRow(1).font = { bold: true };

  for (const { survey, mobiliserName } of rows) {
    const d = survey.data || {};
    const row: Record<string, unknown> = {
      hh: survey.householdId,
      settlement: labelOf(survey.settlementCode),
      mob: mobiliserName || "",
      mobcode: survey.mobiliserCode || "",
      status: survey.status,
      sync: survey.sync?.status || "",
      frappe: survey.sync?.frappeId || "",
      created: fmtDate(survey.createdAt),
      int_start: (d.interview_start_time as string) || "",
      int_end: (d.interview_end_time as string) || "",
    };
    for (const f of fields) row[f.name] = enValue(f, d[f.name]);
    ws.addRow(row);
  }

  // Every person sheet says whose household it is: Household ID, community
  // and mobiliser on each row, so a sheet can be filtered on its own.
  const whoCols = [
    { header: "Household ID", key: "hh", width: 18 },
    { header: "Community", key: "settlement", width: 20 },
    { header: "Mobiliser", key: "mob", width: 20 },
    { header: "Mobiliser code", key: "mobcode", width: 12 },
    { header: "Member no. (in household)", key: "idx", width: 12 },
  ];
  const who = (survey: SurveyDoc, mobiliserName: string | undefined, idx: number) => ({
    hh: survey.householdId,
    settlement: labelOf(survey.settlementCode),
    mob: mobiliserName || "",
    mobcode: survey.mobiliserCode || "",
    idx,
  });
  const groups = repeatGroups().filter(isRepeat);
  const memberGroup = groups.find((g) => g.name === "household_members");
  const birthCertQ = fields.find((f) => f.name === "birth_cert_children");

  if (memberGroup) {
    const sheet = wb.addWorksheet(memberGroup.label.en.slice(0, 28));
    sheet.columns = [
      ...whoCols,
      ...memberGroup.fields.map((f) => ({
        header: f.label.en,
        key: f.name,
        width: Math.min(Math.max(f.label.en.length + 2, 14), 36),
      })),
    ];
    sheet.getRow(1).font = { bold: true };
    for (const { survey, mobiliserName } of rows) {
      (survey.members || []).forEach((m, i) => {
        const row: Record<string, unknown> = who(survey, mobiliserName, i + 1);
        for (const f of memberGroup.fields) row[f.name] = enValue(f, (m as Record<string, unknown>)[f.name]);
        sheet.addRow(row);
      });
    }

    // Children and youth come from the member list by age — exactly the
    // people the dashboard counts (lib/dashboard/definitions countTargetGroups).
    const byName = new Map(memberGroup.fields.map((f) => [f.name, f]));
    for (const band of AGE_BANDS) {
      const bandFields = band.fields.map((n) => byName.get(n)).filter((f): f is Field => !!f);
      const sheet = wb.addWorksheet(band.sheet);
      sheet.columns = [
        ...whoCols,
        ...bandFields.map((f) => ({
          header: f.label.en,
          key: f.name,
          width: Math.min(Math.max(f.label.en.length + 2, 14), 36),
        })),
        { header: "Household: do the children have birth certificates?", key: "hh_birth_cert", width: 22 },
      ];
      sheet.getRow(1).font = { bold: true };
      for (const { survey, mobiliserName } of rows) {
        const hhBirth = birthCertQ ? enValue(birthCertQ, (survey.data || {}).birth_cert_children) : "";
        (survey.members || []).forEach((m, i) => {
          const a = memberAge(m as Record<string, unknown>);
          if (a === null || a < band.lo || a > band.hi) return;
          const row: Record<string, unknown> = { ...who(survey, mobiliserName, i + 1), hh_birth_cert: hhBirth };
          for (const f of bandFields) row[f.name] = enValue(f, (m as Record<string, unknown>)[f.name]);
          sheet.addRow(row);
        });
      }
    }
  }

  // The separate child / youth forms of the first surveys (before every person
  // went into the member list) hold extra detail — immunisation, school name,
  // youth-group interest. Kept on their own tabs so nothing is lost.
  for (const group of groups) {
    const docKey = REPEAT_DOC_KEY[group.name];
    if (!docKey || docKey === "members") continue;
    const withRows = rows.filter(({ survey }) => ((survey[docKey] as unknown[] | undefined) || []).length);
    if (!withRows.length) continue;
    const sheet = wb.addWorksheet(`Old form - ${group.label.en}`.slice(0, 31));
    sheet.columns = [
      ...whoCols.map((c) => (c.key === "idx" ? { ...c, header: "No. on old form" } : c)),
      ...group.fields.map((f) => ({
        header: f.label.en,
        key: f.name,
        width: Math.min(Math.max(f.label.en.length + 2, 14), 36),
      })),
    ];
    sheet.getRow(1).font = { bold: true };
    for (const { survey, mobiliserName } of withRows) {
      ((survey[docKey] as Record<string, unknown>[] | undefined) || []).forEach((item, i) => {
        const row: Record<string, unknown> = who(survey, mobiliserName, i + 1);
        for (const f of group.fields) row[f.name] = enValue(f, item[f.name]);
        sheet.addRow(row);
      });
    }
  }

  // Health / Pregnant / Documents — one sheet each, keyed by Household ID so
  // they join back to the Surveys sheet. Created even when empty, so the
  // workbook always has the same tabs.
  for (const { sheet: sheetName, sectionId } of SECTION_SHEETS) {
    const secFields = sectionFields(sectionId);
    const sheet = wb.addWorksheet(sheetName);
    sheet.columns = [
      { header: "Household ID", key: "hh", width: 18 },
      { header: "Settlement", key: "settlement", width: 20 },
      { header: "Mobiliser", key: "mob", width: 20 },
      { header: "Survey date", key: "date", width: 14 },
      ...secFields.map((f) => ({
        header: f.label.en,
        key: f.name,
        width: Math.min(Math.max(f.label.en.length + 2, 14), 40),
      })),
    ];
    sheet.getRow(1).font = { bold: true };

    for (const { survey, mobiliserName } of rows) {
      const d = survey.data || {};
      // Skip households that answered nothing in this section — the sheet
      // lists records, not one blank line per survey.
      const answered = secFields.some((f) => {
        const v = d[f.name];
        return v !== undefined && v !== null && v !== "" &&
          !(Array.isArray(v) && v.length === 0);
      });
      if (!answered) continue;

      const row: Record<string, unknown> = {
        hh: survey.householdId,
        settlement: labelOf(survey.settlementCode),
        mob: mobiliserName || "",
        date: (d.survey_date as string) || fmtDate(survey.createdAt).slice(0, 10),
      };
      for (const f of secFields) row[f.name] = enValue(f, d[f.name]);
      sheet.addRow(row);
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

/** Daily update reports (CM or PM) — one row per report. */
export async function buildDailyReportsWorkbook(
  rows: { report: ReportDoc; authorName?: string }[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";
  const ws = wb.addWorksheet("Daily reports");
  ws.columns = [
    { header: "Date", key: "date", width: 14 },
    { header: "Name", key: "name", width: 22 },
    { header: "Settlements", key: "settlements", width: 28 },
    { header: "Where did you work & what did you do?", key: "work", width: 50 },
    { header: "What was completed today?", key: "completed", width: 50 },
    { header: "Issues / delays / risks", key: "issues", width: 45 },
    { header: "Priority actions for tomorrow", key: "tomorrow", width: 50 },
    { header: "Submitted at", key: "submitted", width: 20 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const { report, authorName } of rows) {
    const d = report.data || {};
    const settlements = Array.isArray(d.settlements_worked)
      ? (d.settlements_worked as string[])
          .map((c) => SETTLEMENT_BY_CODE[c]?.label || c)
          .join(", ")
      : "";
    ws.addRow({
      date: report.periodDate ? report.periodDate.toISOString().slice(0, 10) : "",
      name: authorName || "",
      settlements,
      work: (d.work_done as string) || "",
      completed: (d.completed_today as string) || "",
      issues: (d.issues_risks as string) || "",
      tomorrow: (d.tomorrow_priorities as string) || "",
      submitted: fmtDate(report.createdAt),
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

function flatCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) {
    // Uploaded files ({key,url,name}) export as their URLs, one per line.
    if (v.length && v.every((x) => x && typeof x === "object" && typeof (x as { url?: unknown }).url === "string")) {
      return v.map((x) => (x as { url: string }).url).join("\n");
    }
    return v.map(String).join(", ");
  }
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** PM weekly reports — narrative data flattened to columns. */
export async function buildWeeklyWorkbook(docs: WeeklyReportDoc[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";
  const ws = wb.addWorksheet("Weekly reports");
  const dataKeys = [
    ...new Set(docs.flatMap((d) => Object.keys(d.data || {}))),
  ];
  ws.columns = [
    { header: "Report ID", key: "reportId", width: 16 },
    { header: "Programme Manager", key: "pm", width: 22 },
    { header: "Week start", key: "start", width: 13 },
    { header: "Week end", key: "end", width: 13 },
    { header: "Status", key: "status", width: 12 },
    { header: "Submitted at", key: "submitted", width: 20 },
    { header: "Director comments", key: "comments", width: 40 },
    ...dataKeys.map((k) => ({ header: k, key: `d_${k}`, width: 32 })),
  ];
  ws.getRow(1).font = { bold: true };
  for (const doc of docs) {
    const row: Record<string, unknown> = {
      reportId: doc.reportId,
      pm: doc.pmName || "",
      start: doc.weekStart.toISOString().slice(0, 10),
      end: doc.weekEnd.toISOString().slice(0, 10),
      status: doc.status,
      submitted: fmtDate(doc.submittedAt),
      comments: doc.directorComments || "",
    };
    for (const k of dataKeys) row[`d_${k}`] = flatCell((doc.data || {})[k]);
    ws.addRow(row);
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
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

/** Monthly reports (all authors) — narrative data flattened to columns. */
export async function buildMonthlyWorkbook(docs: MonthlyReportDoc[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Janman Survey";
  const ws = wb.addWorksheet("Monthly reports");
  const dataKeys = [...new Set(docs.flatMap((d) => Object.keys(d.data || {})))];
  ws.columns = [
    { header: "Report ID", key: "reportId", width: 18 },
    { header: "Month of work", key: "monthOfWork", width: 16 },
    { header: "Author", key: "author", width: 22 },
    { header: "Author role", key: "authorRole", width: 20 },
    { header: "Month start", key: "start", width: 13 },
    { header: "Month end", key: "end", width: 13 },
    { header: "Status", key: "status", width: 12 },
    { header: "Submitted at (IST)", key: "submitted", width: 20 },
    { header: "Deadline", key: "deadline", width: 16 },
    { header: "Late", key: "late", width: 8 },
    { header: "Last edited by", key: "editedBy", width: 22 },
    { header: "Last edited on (IST)", key: "editedOn", width: 20 },
    { header: "Director comments", key: "comments", width: 40 },
    ...dataKeys.map((k) => ({ header: k, key: `d_${k}`, width: 32 })),
  ];
  ws.getRow(1).font = { bold: true };
  for (const doc of docs) {
    const month = monthKey(doc.monthStart);
    const authorRole = doc.authorRole ?? "programme_manager";
    const row: Record<string, unknown> = {
      reportId: doc.reportId,
      monthOfWork: monthLabel(month),
      author: doc.pmName || "",
      authorRole: MONTHLY_AUTHOR_ROLE[authorRole] ?? authorRole,
      // Month bounds are stored as UTC days, so the UTC date is the right one.
      start: doc.monthStart.toISOString().slice(0, 10),
      end: doc.monthEnd.toISOString().slice(0, 10),
      status: doc.status,
      submitted: fmtDateIst(doc.submittedAt),
      // Reports filed before the deadline rule have none stored.
      deadline: doc.deadlineAt ? deadlineLabel(month) : "",
      late: doc.deadlineAt || doc.late !== undefined ? (doc.late ? "Yes" : "No") : "",
      editedBy: doc.lastEditedBy
        ? `${doc.lastEditedBy.name} (${MONTHLY_AUTHOR_ROLE[doc.lastEditedBy.role] ?? doc.lastEditedBy.role})`
        : "",
      editedOn: fmtDateIst(doc.lastEditedAt),
      comments: doc.directorComments || "",
    };
    for (const k of dataKeys) row[`d_${k}`] = flatCell((doc.data || {})[k]);
    ws.addRow(row);
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
