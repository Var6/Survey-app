/**
 * Import the team's "Meeting Excel Status" workbook (SI, Meeting Date, Name of
 * Community, Type of Meeting, Topic Discussion, Attendance Form Attached,
 * Total Participants, Group Photo, Remarks) into meeting_records.
 *
 *   node scripts/import-meeting-excel.cjs <file.xlsx>                               dry run (writes nothing)
 *   node scripts/import-meeting-excel.cjs <file.xlsx> --apply --confirm-host <host>  write to the database in .env.local
 *   add  --uri mongodb://127.0.0.1:27017 --db janman_test  to use another database
 *
 * Meetings already in the app (from the Google Form import or filed in the app)
 * are recognised by their Drive photo / attendance links and skipped, so nothing
 * is added twice. Safe to run again.
 *
 * Dates: in this workbook Excel turned some "D/M/YYYY" texts into dates with day
 * and month swapped, and left the rest as "M/D/YYYY" text. The rule is checked
 * against every meeting already in the app before anything is written; the
 * import refuses to run if it disagrees with any of them.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.join(__dirname, "..");
const { MongoClient } = require(path.join(ROOT, "node_modules", "mongodb"));
const ExcelJS = require(path.join(ROOT, "node_modules", "exceljs"));

const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const APPLY = args.includes("--apply");
const file = args.find((a, i) => !a.startsWith("--") && !["--uri", "--db", "--confirm-host"].includes(args[i - 1]));
if (!file) { console.error("usage: node scripts/import-meeting-excel.cjs <file.xlsx> [--apply --confirm-host <host>]"); process.exit(1); }

/* Community names as typed in the workbook → app community codes (same reading as the other imports). */
const COMMUNITY = {
  "naya kalijaan tola": "kalijaan_naya_tola",
  "kalijaan": "singhia_tola", // "Kalijaan" on its own is read as Kalijaan 2 / Singhia Tola
  "anup nagar": "dhangar_tola",
  "shree ram tola": "khatal_patti",
  "baxaghat": "buxa_ghat",
  "rajendranagar": "maha_dalit_tola",
  "shanti kabar": "shanti_kabra",
  "raza tola": "ambedkar_nagar", // read as Raja Tola / Ambedkar Nagar
  "housing board": "refugee_colony",
  "bargeshnagar": "damka_tola",
  "loot mohalla": "loot_mohalla",
  "kheruganj": "kheruganj",
};
/* Meeting types → the lookup keys the Google Form import created. */
const TYPES = {
  "youth boy's meeting": "Youth Boy's Meeting",
  "youth boys meeting": "Youth Boy's Meeting",
  "youth girl's meeting": "Youth Girl's Meeting",
  "youth girls meeting": "Youth Girl's Meeting",
  "woman meeting": "Woman Meeting",
  "women meeting": "Woman Meeting",
};
const slugify = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const pad = (n) => String(n).padStart(2, "0");
const driveIds = (s) => [...String(s || "").matchAll(/[?&]id=([-\w]{20,})/g)].map((m) => m[1]);
const links = (s) => [...new Set(String(s || "").split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^https:\/\//.test(x)))];
const cellText = (v) =>
  v == null ? "" : v instanceof Date ? v : typeof v === "object" ? v.text || v.hyperlink || (v.richText || []).map((t) => t.text).join("") || "" : String(v);

/** The workbook's two date forms → YYYY-MM-DD (see the header comment). */
function meetingDate(v) {
  if (v instanceof Date) {
    // Excel read "D/M" text as month/day: swap back.
    const y = v.getUTCFullYear(), m = v.getUTCMonth() + 1, d = v.getUTCDate();
    if (d > 12) return null; // cannot have been swapped
    return `${y}-${pad(d)}-${pad(m)}`;
  }
  const t = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v).trim());
  if (!t) return null;
  const [mo, d, y] = [Number(t[1]), Number(t[2]), Number(t[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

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

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  const head = ws.getRow(1).values.slice(1).map((h) => norm(cellText(h)));
  const want = ["si", "meeting date", "name of community", "type of meeting", "topic discussion", "attendance form attached", "total participants", "group photo", "remarks"];
  if (want.some((w, i) => !head[i] || !head[i].startsWith(w))) {
    console.error("Columns not recognised:", head);
    process.exit(1);
  }
  const rows = [];
  ws.eachRow((r, i) => {
    if (i === 1) return;
    const c = (n) => cellText(r.getCell(n).value);
    rows.push({ line: i, si: String(c(1)).trim(), rawDate: r.getCell(2).value, comm: String(c(3)).trim(), type: String(c(4)).trim(),
      topic: String(c(5)).trim(), att: String(c(6)), n: String(c(7)).trim(), photo: String(c(8)), rem: String(c(9)).trim() });
  });

  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 20000 }).connect();
  const db = client.db(dbName);
  const col = db.collection("meeting_records");
  const settlements = Object.fromEntries((await db.collection("settlements").find({}).toArray()).map((s) => [s.code, s.label]));
  const existing = await col.find({}, { projection: { meetingDate: 1, attendanceLinks: 1, photoLinks: 1 } }).toArray();
  const known = new Map();
  for (const r of existing) for (const l of [...(r.attendanceLinks || []), ...(r.photoLinks || [])]) for (const id of driveIds(l)) known.set(id, r);

  // 1. Check the date rule against every meeting the app already has.
  let agree = 0, disagree = [];
  const fresh = [];
  for (const x of rows) {
    const hit = [...driveIds(x.att), ...driveIds(x.photo)].map((id) => known.get(id)).find(Boolean);
    if (hit) {
      const d = meetingDate(x.rawDate);
      if (d === hit.meetingDate) agree++;
      else disagree.push(`SI ${x.si}: workbook ${x.rawDate instanceof Date ? x.rawDate.toISOString().slice(0, 10) + " (date cell)" : x.rawDate} → ${d}, app has ${hit.meetingDate}`);
    } else fresh.push(x);
  }
  console.log(`rows in workbook: ${rows.length} | already in the app: ${rows.length - fresh.length} | new: ${fresh.length}`);
  console.log(`date rule checked on the meetings already in the app: ${agree} agree, ${disagree.length} disagree`);
  disagree.slice(0, 10).forEach((d) => console.log("  -", d));

  // 2. Prepare the new ones.
  const problems = [], docs = [], keys = new Set();
  for (const x of fresh) {
    const code = COMMUNITY[norm(x.comm)];
    const typeLabel = TYPES[norm(x.type)];
    const date = meetingDate(x.rawDate);
    if (!code || !settlements[code]) { problems.push(`SI ${x.si}: community "${x.comm}" not recognised`); continue; }
    if (!typeLabel) { problems.push(`SI ${x.si}: meeting type "${x.type}" not recognised`); continue; }
    if (!date) { problems.push(`SI ${x.si}: date "${x.rawDate}" not readable`); continue; }
    if (date > new Date().toISOString().slice(0, 10)) { problems.push(`SI ${x.si}: date ${date} is in the future`); continue; }
    const count = /^\d+$/.test(x.n) ? Number(x.n) : undefined;
    // A few rows have the topic typed in the attendance column.
    const attLinks = links(x.att);
    const topic = x.topic || (!attLinks.length && x.att.trim() ? x.att.trim() : "") || "(not written)";
    const importKey = crypto.createHash("sha1").update(["meeting-xlsx", x.si, date, x.comm, x.type, x.photo.slice(0, 80)].join("|")).digest("hex").slice(0, 24);
    if (keys.has(importKey)) { problems.push(`SI ${x.si}: duplicate row`); continue; }
    keys.add(importKey);
    docs.push({
      kind: "meeting",
      meetingDate: date, settlementCode: code, communityName: settlements[code],
      typeKey: slugify(typeLabel), typeLabel, topic,
      attendanceLinks: attLinks, ...(count === undefined ? {} : { totalParticipants: count }), photoLinks: links(x.photo),
      remarks: x.rem && !/^(na|n\/a)$/i.test(x.rem) ? x.rem.replace(/^Remarks:\s*/i, "") : undefined,
      source: "import", importKey,
      submittedAt: new Date(`${date}T12:00:00+05:30`),
      history: [{ at: new Date(), by: "Import", note: "Imported from the Meeting Excel Status workbook" }],
      createdAt: new Date(`${date}T12:00:00+05:30`), updatedAt: new Date(),
    });
  }
  const tally = (f) => docs.reduce((a, d) => ((a[f(d)] = (a[f(d)] || 0) + 1), a), {});
  console.log(`ready to add: ${docs.length}`);
  console.log("by community:", tally((d) => d.communityName));
  console.log("by type:", tally((d) => d.typeLabel));
  console.log("by month:", tally((d) => d.meetingDate.slice(0, 7)));
  console.log("without a participant count:", docs.filter((d) => d.totalParticipants === undefined).length);
  if (problems.length) { console.log(`PROBLEMS — skipped (${problems.length}):`); problems.forEach((p) => console.log("  -", p)); }

  if (disagree.length) {
    console.log("\nThe date rule disagrees with meetings already in the app — nothing will be written until that is understood.");
    await client.close();
    process.exit(2);
  }
  if (!APPLY) { console.log("\nDRY RUN — nothing written. Add --apply --confirm-host " + host + " to import."); await client.close(); return; }

  await col.createIndex({ importKey: 1 }, { unique: true, partialFilterExpression: { importKey: { $type: "string" } } });
  const res = docs.length
    ? await col.bulkWrite(docs.map((d) => ({ updateOne: { filter: { importKey: d.importKey }, update: { $setOnInsert: d }, upsert: true } })), { ordered: false })
    : { upsertedCount: 0 };
  console.log(`\nAPPLIED: ${res.upsertedCount} meetings added, ${docs.length - res.upsertedCount} already there.`);
  await client.close();
})().catch((e) => { console.error("FAILED:", e.stack || e.message); process.exit(1); });
