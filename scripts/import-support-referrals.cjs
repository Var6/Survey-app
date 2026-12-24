/**
 * Import the Health Referral, Legal Aid and Child Admission tabs of the team's
 * "Community Support Final List" workbook into support_records. (The Document
 * Supports tab was imported earlier by scripts/import-support-records.cjs.)
 *
 *   node scripts/import-support-referrals.cjs <file.xlsx>                               dry run (writes nothing)
 *   node scripts/import-support-referrals.cjs <file.xlsx> --apply --confirm-host <host>  write to the database in .env.local
 *   add  --uri mongodb://127.0.0.1:27017 --db janman_test  to use another database
 *
 * - Rows are NOT linked to cases (linkStatus "unlinked") and no case is closed.
 *   Legal Aid never has a case.
 * - A row already in the app (same referral + date + name + phone + community),
 *   or repeated in the file, is skipped and listed. Safe to run again.
 * - CM: the community's only CM when there is exactly one, else none.
 * - Dates: unlike the Meeting workbook, this one needs NO day/month swap —
 *   checked against the 400 document rows already in the app (date cells match
 *   as stored, text is "M/D/YYYY"). Do not copy the Meeting workbook's rule here.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.join(__dirname, "..");
const ExcelJS = require(path.join(ROOT, "node_modules", "exceljs"));

const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const APPLY = args.includes("--apply");
const file = args.find((a, i) => !a.startsWith("--") && !["--uri", "--db", "--confirm-host"].includes(args[i - 1]));
if (!file) { console.error("usage: node scripts/import-support-referrals.cjs <file.xlsx> [--apply --confirm-host <host>]"); process.exit(1); }

const env = {};
for (const l of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split("\n")) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
  if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.MONGODB_URI = opt("--uri") || env.MONGODB_URI;
process.env.MONGODB_DB = opt("--db") || env.MONGODB_DB || "janman_survey";

const { createJiti } = require(path.join(ROOT, "node_modules", "jiti"));
const jiti = createJiti(__filename, { fsCache: false, moduleCache: false, alias: { "@": ROOT } });

const pad = (n) => String(n).padStart(2, "0");
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const nameOf = (s) => String(s || "").trim().replace(/\s+/g, " ");
const cellText = (v) =>
  v == null ? "" : v instanceof Date ? v : typeof v === "object" ? v.text || v.hyperlink || (v.richText || []).map((t) => t.text).join("") || "" : String(v);
const isNA = (s) => /^(na|n\/a|nil|-|none)?$/i.test(String(s).trim());

/** Excel date cell → YYYY-MM-DD as stored; text is M/D/YYYY. */
function sheetDate(v) {
  if (v instanceof Date) {
    const y = v.getUTCFullYear(), m = v.getUTCMonth() + 1, d = v.getUTCDate();
    return { date: `${y}-${pad(m)}-${pad(d)}` };
  }
  const t = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v).trim());
  if (!t) return { date: null };
  const [mo, d, y] = [Number(t[1]), Number(t[2]), Number(t[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return { date: null };
  return { date: `${y}-${pad(mo)}-${pad(d)}` };
}

/** Status: first "Status" column decides; "Complate" is the sheet's spelling. */
function statusOf(raw) {
  const t = norm(raw);
  if (/^compl/.test(t)) return "complete";
  if (/^follow/.test(t)) return "follow_up_required";
  return null;
}

(async () => {
  const uri = process.env.MONGODB_URI;
  const host = new URL(uri.replace("mongodb+srv", "https").replace(/^mongodb:/, "http:")).host;
  console.log(`target: ${host} / ${process.env.MONGODB_DB}  mode: ${APPLY ? "APPLY (writes)" : "DRY RUN (writes nothing)"}`);
  if (APPLY && opt("--confirm-host") !== host) {
    console.error(`Refusing to write: add  --confirm-host ${host}  (exactly the host above).`);
    process.exit(1);
  }

  const schema = jiti(path.join(ROOT, "lib/support/schema.ts"));
  const { COMMUNITY } = jiti(path.join(ROOT, "lib/support/importer.ts"));
  const { parseLinks } = jiti(path.join(ROOT, "lib/meeting-records.ts"));
  const { onlyCmOf } = jiti(path.join(ROOT, "lib/support/service.ts"));
  const { supportRecordsCol, ensureIndexes } = jiti(path.join(ROOT, "lib/models.ts"));
  const { settlementLabels } = jiti(path.join(ROOT, "lib/settlements.ts"));
  const labels = await settlementLabels();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const sheet = (re) => wb.worksheets.find((w) => re.test(w.name));
  const tabs = [
    { ws: sheet(/^health/i), kind: "health" },
    { ws: sheet(/^legal/i), kind: "legal_aid" },
    { ws: sheet(/^child/i), kind: "education" },
  ];
  /** Rows after the "SI.No" header, with each cell's raw value. */
  const body = (ws) => {
    let head = -1;
    const rows = [];
    ws.eachRow((r, i) => {
      const first = norm(cellText(r.getCell(1).value));
      if (head < 0) { if (/^si\.?\s*no/.test(first)) head = i; return; }
      const cells = Array.from({ length: Math.max(r.cellCount, 16) }, (_, k) => r.getCell(k + 1).value);
      if (cells.every((c) => !String(cellText(c)).trim())) return;
      rows.push({ line: i, cells });
    });
    return rows;
  };

  const col = await supportRecordsCol();
  const live = await col.find({ referral: { $in: ["health", "legal_aid", "education"] } }).toArray();
  const digits = (p) => String(p || "").replace(/\D/g, "");
  const dedupeKey = (referral, date, name, phone, code) => [referral, date, norm(name), digits(phone), code].join("|");
  const liveKeys = new Map(live.map((d) => [dedupeKey(d.referral, d.supportDate, d.beneficiaryName, d.phone, d.settlementCode), d]));

  const cmCache = new Map();
  const cmOf = async (code) => {
    if (!cmCache.has(code)) { const u = await onlyCmOf(code); cmCache.set(code, u ? { id: u._id, name: u.name } : null); }
    return cmCache.get(code);
  };

  const warnings = [], problems = [], skipped = [], docs = [];
  const seen = new Map();
  const counts = {};

  for (const { ws, kind } of tabs) {
    if (!ws) { warnings.push(`tab for ${kind} not found in the workbook`); continue; }
    const rows = body(ws);
    counts[ws.name.trim()] = rows.length;
    for (const { line, cells } of rows) {
      const tag = `${ws.name.trim().split(/\s+/)[0]} row ${line}`;
      const c = (n) => cells[n - 1];
      const t = (n) => String(cellText(c(n))).trim();
      let community, name, phoneRaw, age, issue, photoRaw, statusRaw, remarksRaw, dateCell, types, details = {}, referral = kind, extraRemarks = [];
      if (kind === "health") {
        [dateCell, community, name, phoneRaw, age, issue, photoRaw, statusRaw] = [c(2), t(3), t(4), t(5), t(6), t(7), t(8), t(9)];
        // The second "Status" column is, in practice, a free-text remark (or NA).
        remarksRaw = t(10);
        if (statusOf(remarksRaw)) {
          if (statusOf(remarksRaw) !== statusOf(statusRaw)) warnings.push(`${tag}: the two Status columns disagree (“${statusRaw}” / “${remarksRaw}”) — the first one is used`);
          remarksRaw = "";
        }
        types = ["hospital_phc_referral"];
        details = { health_issue: nameOf(issue), ...(age ? { age } : {}) };
        if (!issue) { problems.push(`${tag}: no health issue / concern`); continue; }
      } else if (kind === "legal_aid") {
        [dateCell, community, name, phoneRaw, age, statusRaw, remarksRaw] = [c(2), t(3), t(5), t(8), t(7), t(10), t(11)];
        issue = t(4) || t(9);
        if (t(4) && t(9) && norm(t(4)) !== norm(t(9))) warnings.push(`${tag}: the two Legal Issue columns differ (“${t(4)}” / “${t(9)}”) — the first one is used`);
        photoRaw = "";
        const ref = norm(t(6));
        const hit = schema.supportTypesFor("legal_aid").find((x) => norm(x.label) === ref);
        if (!hit) warnings.push(`${tag}: referral “${t(6)}” is not one of the Legal Aid types — saved as "Legal aid"`);
        types = [hit ? hit.key : "legal_aid"];
        details = { legal_issue: nameOf(issue), ...(age ? { age } : {}) };
        if (!issue) { problems.push(`${tag}: no legal issue`); continue; }
      } else {
        // Child Admission / School Enrolment: column order from the tab's header.
        [dateCell, community, name, phoneRaw, photoRaw, statusRaw, remarksRaw] = [c(2), t(3), t(4), t(11), t(14), t(15), t(16)];
        referral = "education";
        types = ["admission_pending"];
        const school = t(12), cls = t(13), last = t(9);
        details = { ...(school ? { current_school: school } : {}), ...(last ? { last_class: last } : {}) };
        const more = [["Parent / guardian", t(5)], ["Gender", t(6)], ["Age", t(7)], ["Current status", t(8)], ["Reason for not attending", t(10)], ["Class", cls]].filter(([, v]) => v);
        if (more.length) extraRemarks.push(more.map(([k, v]) => `${k}: ${v}`).join("; "));
      }

      const code = COMMUNITY[norm(community)];
      if (!code || !labels[code]) { problems.push(`${tag}: community “${community}” is not a known community`); continue; }
      const dt = sheetDate(dateCell);
      if (!dt.date) { problems.push(`${tag}: date “${dateCell instanceof Date ? dateCell.toISOString() : dateCell}” not readable`); continue; }
      if (dt.date > today) { problems.push(`${tag}: date ${dt.date} is in the future`); continue; }
      if (dt.swapped) warnings.push(`${tag}: date cell shown by Excel as ${dt.shown}, read as ${dt.date} (day and month swapped back) — check`);
      const bname = nameOf(name);
      if (bname.length < 2) { problems.push(`${tag}: no beneficiary name`); continue; }
      if (schema.isNameLost(bname)) { problems.push(`${tag}: the name is question marks`); continue; }

      const status = statusOf(statusRaw);
      if (!status) warnings.push(`${tag}: status ${statusRaw ? `“${statusRaw}” not recognised` : "blank"} — treated as follow-up required`);

      // Phone as typed (a number cell has no spaces); NA / blank → none.
      const phone = isNA(phoneRaw) ? undefined : phoneRaw;

      let photoLinks = [];
      if (photoRaw) {
        try { photoLinks = parseLinks(photoRaw, "Photo"); }
        catch (e) { warnings.push(`${tag}: photo link dropped — ${e.message}`); }
      }
      const remarkParts = [isNA(remarksRaw) ? "" : remarksRaw.replace(/^Remarks:\s*/i, ""), ...extraRemarks].filter(Boolean);
      const remarks = remarkParts.join("\n") || undefined;

      const k = dedupeKey(referral, dt.date, bname, phone, code);
      const liveHit = liveKeys.get(k);
      if (liveHit) { skipped.push(`${tag}: already in the app — ${referral} ${dt.date} ${bname} (${labels[code]})`); continue; }
      if (seen.has(k)) { skipped.push(`${tag}: repeats ${seen.get(k)} — ${referral} ${dt.date} ${bname} (${labels[code]})`); continue; }
      seen.set(k, tag);

      const ref = schema.REFERRAL_BY_KEY[referral];
      const importKey = crypto.createHash("sha1").update(["support-referrals", k].join("|")).digest("hex").slice(0, 24);
      const cm = await cmOf(code);
      const when = new Date(`${dt.date}T12:00:00+05:30`);
      docs.push({
        supportDate: dt.date, settlementCode: code, communityName: labels[code],
        referral, referralLabel: ref.label, beneficiaryName: bname, ...(phone ? { phone } : {}),
        supportTypes: types, supportTypeLabels: schema.typeLabels(referral, types),
        details, photoLinks, status: status || "follow_up_required", ...(remarks ? { remarks } : {}),
        linkStatus: "unlinked", verification: "not_needed",
        ...(cm ? { cmId: cm.id, cmName: cm.name, cmInferred: true } : {}),
        source: "import", importKey, submittedAt: when,
        history: [{ at: new Date(), by: "Import", note: `Imported from the Community Support Final List workbook (${ws.name.trim()}, row ${line})` }],
        createdAt: when, updatedAt: new Date(),
      });
    }
  }

  const tally = (f) => docs.reduce((a, d) => ((a[f(d)] = (a[f(d)] || 0) + 1), a), {});
  console.log("\nrows per tab:", counts);
  console.log(`ready to add: ${docs.length} (live records of these referrals today: ${live.length})`);
  console.log("by referral:", tally((d) => d.referralLabel));
  console.log("by status:", tally((d) => d.status));
  console.log("by community:", tally((d) => d.communityName));
  console.log("by CM:", tally((d) => d.cmName || "none"));
  console.log("with photo:", docs.filter((d) => d.photoLinks.length).length, "| without phone:", docs.filter((d) => !d.phone).length);
  console.log(`\nSKIPPED as already present / repeated (${skipped.length}):`);
  skipped.forEach((s) => console.log("  -", s));
  if (warnings.length) { console.log(`\nWARNINGS (${warnings.length}):`); warnings.forEach((w) => console.log("  -", w)); }
  if (problems.length) { console.log(`\nPROBLEMS — these rows are skipped (${problems.length}):`); problems.forEach((p) => console.log("  -", p)); }

  if (!APPLY) { console.log(`\nDRY RUN — nothing written. Add --apply --confirm-host ${host} to import.`); process.exit(0); }

  await ensureIndexes();
  const res = docs.length
    ? await col.bulkWrite(docs.map((d) => ({ updateOne: { filter: { importKey: d.importKey }, update: { $setOnInsert: d }, upsert: true } })), { ordered: false })
    : { upsertedCount: 0 };
  console.log(`\nAPPLIED: ${res.upsertedCount} records added, ${docs.length - res.upsertedCount} already there. No case linked or closed.`);
  process.exit(0);
})().catch((e) => { console.error("FAILED:", e.stack || e.message); process.exit(1); });
