/**
 * Import the "Camp Referral Details" workbook (one sheet per camp: SI, name, contact,
 * age, sex, high-risk, issue, completed / follow-up / closed) into camp_patients,
 * linked to the camp reports already filed in the app (meeting_records, kind "camp").
 *
 *   node scripts/import-camp-patients.cjs <file.xlsx>                               dry run (writes nothing)
 *   node scripts/import-camp-patients.cjs <file.xlsx> --apply --confirm-host <host>  write to the database in .env.local
 *   add  --uri mongodb://127.0.0.1:27017 --db janman_test  to use another database
 *   add  --set "<sheet>=<community code>[@<camp report id>]"  (repeatable) to override how a sheet is read
 *
 * Columns are found by their header text, never by position (the sheets differ).
 * Each sheet is tied to a community code and, when exactly one filed camp report fits
 * (community + kind of camp + a date in the sheet title), to that report. A sheet with no
 * matching report is imported UNLINKED (no campRecordId) and listed below — no camp
 * report is ever created here. Re-running adds nothing (importKey = sheet + serial).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.join(__dirname, "..");
const { MongoClient } = require(path.join(ROOT, "node_modules", "mongodb"));
const ExcelJS = require(path.join(ROOT, "node_modules", "exceljs"));

const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const optAll = (n) => args.flatMap((a, i) => (a === n ? [args[i + 1]] : []));
const APPLY = args.includes("--apply");
const VALUE_FLAGS = ["--uri", "--db", "--confirm-host", "--set"];
const file = args.find((a, i) => !a.startsWith("--") && !VALUE_FLAGS.includes(args[i - 1]));
if (!file) { console.error("usage: node scripts/import-camp-patients.cjs <file.xlsx> [--apply --confirm-host <host>]"); process.exit(1); }

const norm = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().toLowerCase();
const cellText = (v) =>
  v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10)
  : typeof v === "object" ? (v.result !== undefined ? String(v.result ?? "") : v.text || (v.richText || []).map((t) => t.text).join("") || "") : String(v);

/**
 * Each worksheet → the community it belongs to (same name reading as import-meeting-excel.cjs:
 * Kalijaan → singhia_tola, Raja Tola → ambedkar_nagar, Shanti Kabar → shanti_kabra,
 * Sree Ram Tola → khatal_patti, Anupnagar → dhangar_tola …), the kind of camp, and the row of
 * the workbook's "ALL" summary it should add up to.
 * Muzaffar Ahmed Nagar is not a community in the app: its two sheets are read with NO community
 * (imported unlinked) until MIS attaches them to a camp — or use --set to say which.
 */
const SHEETS = [
  { match: /^shanti kabar/, code: "shanti_kabra", kind: "health", all: 1 },
  { match: /^muzffar ahmed nagar$/, code: "", kind: "health", all: 2 },
  { match: /^muzaffar ahemad nagar-21-dec/, code: "", kind: "health", all: 3, titleDate: true },
  { match: /^loot maholla eye/, code: "loot_mohalla", kind: "eye", all: 4 },
  { match: /^raja tola/, code: "ambedkar_nagar", kind: "health", all: 5 },
  { match: /^kheruganj/, code: "kheruganj", kind: "health", all: 6 },
  { match: /^sree ram tola/, code: "khatal_patti", kind: "health", all: 7 },
  { match: /^kalijaan/, code: "singhia_tola", kind: "health", all: 8 },
  { match: /^anupnagar eye/, code: "dhangar_tola", kind: "eye", all: 9 },
];
const EYE_RE = /\beye\b|motiya|cataract|netra|operation|opretion/i;

/** Header text → the field it holds. */
const HEADERS = [
  ["serial", /^(si|s\.? ?no\.?|sl\.? ?no\.?)$/],
  ["community", /community/],
  ["name", /^(beneficiary'?s? name|name)$/],
  ["phone", /contact|phone|mobile/],
  ["age", /^age$/],
  ["sex", /^(sex|gend[ae]r)$/],
  ["highRisk", /high ?risk/],
  ["issue", /^issue/],
  ["xray", /x-?ray/],
  ["bp", /^bp$/],
  ["completed", /^completed/],
  ["followUp", /follow/],
  ["closed", /closed/],
];

function findHeader(ws) {
  for (let r = 1; r <= Math.min(ws.rowCount, 8); r++) {
    const row = ws.getRow(r);
    const map = {};
    for (let c = 1; c <= ws.columnCount; c++) {
      const t = norm(cellText(row.getCell(c).value));
      if (!t) continue;
      for (const [key, re] of HEADERS) if (!(key in map) && re.test(t)) { map[key] = c; break; }
    }
    if (map.name && map.age) {
      // The serial column may have a blank header (Loot Maholla): it is the first column, full of numbers.
      if (!map.serial && map.name > 1) map.serial = 1;
      return { row: r, map };
    }
  }
  return null;
}

const yes = (v) => /^(yes|y|true|ture|1)\b/i.test(String(v == null ? "" : v).trim()) || v === true;
const no = (v) => /^(no|n|false|0)$/i.test(String(v == null ? "" : v).trim()) || v === false;
function sexOf(v) {
  const t = norm(v);
  if (!t) return undefined;
  if (/^(m|male)$/.test(t)) return "M";
  if (/^(f|female)$/.test(t)) return "F";
  return "Other";
}
function phoneOf(v) {
  if (v == null || v === "") return undefined;
  if (typeof v === "number") return String(Math.round(v));
  const t = cellText(v).replace(/\s+/g, " ").trim();
  return t || undefined;
}
const tally = (arr, f) => arr.reduce((a, d) => ((a[f(d)] = (a[f(d)] || 0) + 1), a), {});

(async () => {
  const env = {};
  for (const l of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
    if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  const uri = opt("--uri") || env.MONGODB_URI;
  const dbName = opt("--db") || env.MONGODB_DB || "janman_survey";
  const host = new URL(uri.replace("mongodb+srv", "https").replace(/^mongodb:/, "http:")).host;
  console.log(`target: ${host} / ${dbName}  mode: ${APPLY ? "APPLY" : "DRY RUN"}`);
  if (APPLY && opt("--confirm-host") !== host) {
    console.error(`Refusing to write: add  --confirm-host ${host}  (exactly the host above).`);
    process.exit(1);
  }
  const overrides = {};
  for (const s of optAll("--set")) {
    const m = /^(.+?)=([a-z0-9_]*)(?:@([0-9a-f]{24}))?$/.exec(s || "");
    if (!m) { console.error(`--set "${s}" is not "<sheet>=<code>[@<camp id>]"`); process.exit(1); }
    overrides[norm(m[1])] = { code: m[2], campId: m[3] };
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);

  // The workbook's own summary ("ALL" sheet): SI, Community, Type Of Camp, Patient, Follow Up.
  const summary = {};
  const allWs = wb.worksheets.find((w) => norm(w.name) === "all");
  if (allWs) {
    allWs.eachRow((r) => {
      const si = Number(cellText(r.getCell(2).value));
      if (Number.isInteger(si) && si > 0) {
        summary[si] = {
          community: cellText(r.getCell(3).value).trim(), type: cellText(r.getCell(4).value).trim(),
          patients: Number(cellText(r.getCell(5).value)) || 0, followUp: cellText(r.getCell(6).value).trim() === "" ? null : Number(cellText(r.getCell(6).value)),
        };
      }
    });
  } else console.log('WARNING: no "ALL" summary sheet found — counts are not compared.');

  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 20000 }).connect();
  const db = client.db(dbName);
  const settlements = Object.fromEntries((await db.collection("settlements").find({}).toArray()).map((s) => [s.code, s.label]));
  const camps = await db.collection("meeting_records").find({ kind: "camp" }).sort({ meetingDate: 1 }).toArray();
  console.log(`camp reports in the app: ${camps.length}`);

  const sheetsOut = [], docs = [], problems = [], keys = new Set();
  for (const ws of wb.worksheets) {
    if (norm(ws.name) === "all") continue;
    const cfg0 = SHEETS.find((s) => s.match.test(norm(ws.name)));
    if (!cfg0) { problems.push(`sheet "${ws.name}": not recognised — skipped`); continue; }
    const cfg = { ...cfg0 };
    const ov = overrides[norm(ws.name)];
    if (ov) { cfg.code = ov.code; cfg.forceCamp = ov.campId; }
    const hdr = findHeader(ws);
    if (!hdr) { problems.push(`sheet "${ws.name}": header row not found — skipped`); continue; }
    const c = hdr.map;

    // Camp report for this sheet: community + kind of camp (+ date in the title).
    const title = cellText(ws.getRow(1).getCell(1).value);
    const td = /(\d{1,2})-(\d{1,2})-(\d{4})/.exec(title);
    const titleDate = td ? `${td[3]}-${td[2].padStart(2, "0")}-${td[1].padStart(2, "0")}` : null;
    let camp = null, why = "";
    if (cfg.forceCamp) {
      camp = camps.find((x) => String(x._id) === cfg.forceCamp);
      why = camp ? "set with --set" : `--set camp ${cfg.forceCamp} not found`;
    } else if (!cfg.code) why = "community not in the app";
    else if (!settlements[cfg.code]) why = `community code ${cfg.code} not in settlements`;
    else {
      let cand = camps.filter((x) => x.settlementCode === cfg.code);
      const n0 = cand.length;
      if (!n0) why = "no camp report filed for this community";
      else {
        if (cand.length > 1) {
          const k = cand.filter((x) => EYE_RE.test(`${x.topic} ${x.stakeholderName}`) === (cfg.kind === "eye"));
          if (k.length) cand = k;
        }
        if (cand.length > 1 && titleDate) { const d = cand.filter((x) => x.meetingDate === titleDate); if (d.length) cand = d; }
        if (cand.length === 1) { camp = cand[0]; why = `${n0 > 1 ? `${n0} camps in the community; ` : ""}${cfg.kind} camp${n0 > 1 ? " picked" : ""}`; }
        else why = `${cand.length} camp reports fit — cannot tell which`;
      }
    }
    const code = camp ? camp.settlementCode : cfg.code;

    // Rows.
    const out = [], noName = [];
    let blank = 0;
    const seen = {};
    for (let r = hdr.row + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (k) => (c[k] ? row.getCell(c[k]).value : null);
      const cells = Array.from({ length: ws.columnCount }, (_, i) => cellText(row.getCell(i + 1).value).trim());
      const name = cellText(get("name")).replace(/\s+/g, " ").trim();
      const hasData = cells.some((t, i) => t && i + 1 !== c.serial && i + 1 !== c.community);
      if (!hasData) { blank++; continue; }
      if (!name) { noName.push(`${r} (SI ${cellText(get("serial")) || "?"})`); continue; }
      let serial = Number(cellText(get("serial")));
      if (!Number.isInteger(serial) || serial < 1) serial = r - hdr.row;
      seen[serial] = (seen[serial] || 0) + 1;
      const importKey = crypto.createHash("sha1").update(["camp-patient-xlsx", norm(ws.name), serial, seen[serial] > 1 ? `#${seen[serial]}` : ""].join("|")).digest("hex").slice(0, 24);
      if (keys.has(importKey)) { problems.push(`${ws.name} row ${r}: duplicate key`); continue; }
      keys.add(importKey);

      const ageRaw = cellText(get("age")).trim();
      const age = /^\d+$/.test(ageRaw) && Number(ageRaw) <= 120 ? Number(ageRaw) : undefined;
      const hr = get("highRisk");
      const closedRaw = cellText(get("closed")).trim();
      const doc = {
        ...(camp ? { campRecordId: camp._id } : {}),
        settlementCode: code || "",
        communityName: code ? settlements[code] || camp?.communityName || "" : cellText(ws.getRow(1).getCell(1).value).replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim(),
        ...(c.community && cellText(get("community")).trim() && norm(cellText(get("community"))) !== norm(settlements[code] || "") ? { communityAsTyped: cellText(get("community")).replace(/\s+/g, " ").trim() } : {}),
        sourceSheet: ws.name.trim(), serial, name,
        ...(phoneOf(get("phone")) ? { phone: phoneOf(get("phone")) } : {}),
        ...(age !== undefined ? { age } : {}),
        ...(sexOf(get("sex")) ? { sex: sexOf(get("sex")) } : {}),
        ...(yes(hr) ? { highRisk: true } : no(hr) ? { highRisk: false } : {}),
        ...(cellText(get("issue")).trim() ? { issue: cellText(get("issue")).replace(/\s+/g, " ").trim() } : {}),
        ...(cellText(get("xray")).trim() ? { xrayScreening: cellText(get("xray")).trim() } : {}),
        ...(cellText(get("bp")).trim() ? { bp: cellText(get("bp")).trim() } : {}),
        completed: yes(get("completed")), followUpRequired: yes(get("followUp")), caseClosed: yes(get("closed")),
        // "Yes Surgery Done": keep the words, the yes/no alone would lose them.
        ...(closedRaw && !/^(yes|no|true|false)$/i.test(closedRaw) ? { note: closedRaw } : {}),
        source: "import", importKey,
        history: [{ at: new Date(), by: "Import", note: "Imported from the Camp Referral Details workbook" }],
        createdAt: new Date(), updatedAt: new Date(),
      };
      out.push(doc);
    }
    docs.push(...out);
    sheetsOut.push({ ws: ws.name.trim(), cfg, camp, why, out, noName, blank, code });
  }

  // ── Report ───────────────────────────────────────────────────────────────
  console.log("\n=== sheets → community → camp report ===");
  for (const s of sheetsOut) {
    const camp = s.camp;
    console.log(`- [${s.ws}] community: ${s.code ? `${s.code} (${settlements[s.code]})` : "(none)"}  →  ${camp ? `camp ${String(camp._id)} ${camp.meetingDate} ${camp.communityName}${camp.totalParticipants != null ? `, ${camp.totalParticipants} participants` : ""}  [${s.why}]` : `UNLINKED — needs a camp report (${s.why})`}`);
  }
  const claimed = new Set(sheetsOut.filter((s) => s.camp).map((s) => String(s.camp._id)));
  const noSheet = camps.filter((x) => !claimed.has(String(x._id)));
  if (noSheet.length) {
    console.log("camp reports with no patient sheet:");
    noSheet.forEach((x) => console.log(`  - ${String(x._id)} ${x.meetingDate} ${x.communityName}`));
  }

  console.log("\n=== per sheet ===");
  console.log(["sheet", "patients", "completed", "follow-up", "closed", "high-risk", "no-name", "blank"].join("\t"));
  for (const s of sheetsOut) {
    const o = s.out;
    console.log([s.ws, o.length, o.filter((d) => d.completed).length, o.filter((d) => d.followUpRequired).length, o.filter((d) => d.caseClosed).length, o.filter((d) => d.highRisk).length, s.noName.length, s.blank].join("\t"));
    if (s.noName.length) console.log(`    rows with no name skipped — they have other data; sheet row (SI): ${s.noName.join(", ")}`);
  }
  console.log(`TOTAL patients: ${docs.length} | completed ${docs.filter((d) => d.completed).length} | follow-up ${docs.filter((d) => d.followUpRequired).length} | closed ${docs.filter((d) => d.caseClosed).length} | high-risk ${docs.filter((d) => d.highRisk).length}`);
  console.log(`linked: ${docs.filter((d) => d.campRecordId).length} | unlinked: ${docs.filter((d) => !d.campRecordId).length}`);
  console.log("sex:", tally(docs, (d) => d.sex || "(blank)"), "| no age:", docs.filter((d) => d.age === undefined).length, "| no phone:", docs.filter((d) => !d.phone).length);

  console.log("\n=== vs the workbook's \"ALL\" summary ===");
  const mism = [];
  for (const s of sheetsOut) {
    const a = summary[s.cfg.all];
    if (!a) { mism.push(`${s.ws}: no row ${s.cfg.all} in "ALL"`); continue; }
    const fu = s.out.filter((d) => d.followUpRequired).length;
    const okP = a.patients === s.out.length, okF = a.followUp === null || a.followUp === fu;
    console.log(`  ALL #${s.cfg.all} ${a.community} / ${a.type}: patients ${a.patients} vs ${s.out.length} ${okP ? "✓" : "✗"} | follow-up ${a.followUp === null ? "(blank)" : a.followUp} vs ${fu} ${okF ? "✓" : "✗"}   [${s.ws}]`);
    if (!okP) mism.push(`${s.ws}: patients ${s.out.length}, ALL says ${a.patients}`);
    if (!okF) mism.push(`${s.ws}: follow-up ${fu}, ALL says ${a.followUp}`);
  }
  console.log(mism.length ? `MISMATCHES (${mism.length}):` : "no mismatches");
  mism.forEach((m) => console.log("  -", m));
  if (problems.length) { console.log(`PROBLEMS (${problems.length}):`); problems.forEach((p) => console.log("  -", p)); }

  const col = db.collection("camp_patients");
  const existing = new Set((await col.find({ importKey: { $in: docs.map((d) => d.importKey) } }, { projection: { importKey: 1 } }).toArray()).map((d) => d.importKey));
  console.log(`\nalready in camp_patients: ${existing.size} | would be added: ${docs.length - existing.size}`);

  if (!APPLY) { console.log("\nDRY RUN — nothing written. Add --apply --confirm-host " + host + " to import."); await client.close(); return; }
  await col.createIndex({ importKey: 1 }, { unique: true, partialFilterExpression: { importKey: { $type: "string" } } });
  const res = docs.length
    ? await col.bulkWrite(docs.map((d) => ({ updateOne: { filter: { importKey: d.importKey }, update: { $setOnInsert: d }, upsert: true } })), { ordered: false })
    : { upsertedCount: 0 };
  console.log(`\nAPPLIED: ${res.upsertedCount} patients added, ${docs.length - res.upsertedCount} already there.`);
  await client.close();
})().catch((e) => { console.error("FAILED:", e.stack || e.message); process.exit(1); });
