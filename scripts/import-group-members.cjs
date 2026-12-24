/**
 * Import the "Group Data (Urban Initiative)" workbook into group_members:
 *   sheet "Woman'Group"  → women          (Si. No., Name, Tola, Mobile Number)
 *   sheet "Youth Group"  → youth_boys
 *   sheet "Female Group" → youth_girls
 *   sheet "Children "    → children       (SI, Community, Name, Age, Parents Name, Phone)
 * and checks the "Group Status" sheet against what the member sheets contain.
 *
 *   node scripts/import-group-members.cjs <file.xlsx>                                dry run (writes nothing)
 *   node scripts/import-group-members.cjs <file.xlsx> --apply --confirm-host <host>  write to the database in .env.local
 *   add  --uri mongodb://127.0.0.1:27017 --db janman_test  to use another database
 *   add  --children-csv <file.csv>  to compare the children's CSV with the sheet; rows only the CSV has are added
 *
 * Tola spellings are normalised to the app's community codes (see TOLA below).
 * Rows with a blank name are skipped. A member is recognised by a key made from
 * group + community + name + phone (+ parent's name for children), so a person is
 * added once — within the file and against the database. Safe to run again.
 * The mobilizer is not imported: it is read from the CMs assigned to the community.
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
const file = args.find((a, i) => !a.startsWith("--") && !["--uri", "--db", "--confirm-host", "--children-csv"].includes(args[i - 1]));
if (!file) { console.error("usage: node scripts/import-group-members.cjs <file.xlsx> [--children-csv <file.csv>] [--apply --confirm-host <host>]"); process.exit(1); }

/* Tola as typed (letters only, lower case) → app community code (same reading as import-meeting-excel.cjs). */
const TOLA = {
  kalijaan: "singhia_tola", // "Kalijaan" on its own is read as Kalijaan 2 / Singhia Tola
  kalijan: "singhia_tola",
  nayakalijan: "kalijaan_naya_tola", nayakalijaan: "kalijaan_naya_tola", nayakalijaantola: "kalijaan_naya_tola",
  nayakalijantola: "kalijaan_naya_tola", kalijaannayatola: "kalijaan_naya_tola", kalijannayatola: "kalijaan_naya_tola",
  anupnagar: "dhangar_tola",
  shreeramtola: "khatal_patti", sreeramtola: "khatal_patti",
  baxaghat: "buxa_ghat", bakshaghat: "buxa_ghat", bakshghat: "buxa_ghat", buxaghat: "buxa_ghat",
  rajendranagar: "maha_dalit_tola", rajendranagr: "maha_dalit_tola",
  shantikabar: "shanti_kabra", shantikabra: "shanti_kabra",
  razatola: "ambedkar_nagar", razatoal: "ambedkar_nagar", rajatola: "ambedkar_nagar", // read as Raja Tola / Ambedkar Nagar
  housingboard: "refugee_colony", housingbord: "refugee_colony",
  bargeshnagar: "damka_tola", bargeshanagar: "damka_tola",
  lootmohalla: "loot_mohalla", lootmaholla: "loot_mohalla",
  kheruganj: "kheruganj",
};
const GROUPS = [
  { key: "women", sheet: "Woman'Group", label: "Women's group" },
  { key: "youth_boys", sheet: "Youth Group", label: "Youth boys' group" },
  { key: "youth_girls", sheet: "Female Group", label: "Youth girls' group" },
  { key: "children", sheet: "Children", label: "Children's group" },
];
const flat = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
const norm = (s) => String(s || "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
const digits = (s) => String(s || "").replace(/\D/g, "");
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const cellText = (v) =>
  v == null ? "" : typeof v === "object" ? v.text || v.hyperlink || (v.richText || []).map((t) => t.text).join("") || (v.result != null ? String(v.result) : "") : String(v);
const keyOf = (g, code, name, phone, parent) =>
  crypto.createHash("sha1").update(["group-xlsx", g, code, norm(name), digits(phone), g === "children" ? norm(parent) : ""].join("|")).digest("hex").slice(0, 24);

/** A small CSV reader (quotes, commas, newlines in quotes). */
function parseCsv(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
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
  const sheetOf = (name) => wb.worksheets.find((w) => w.name.trim().toLowerCase() === name.toLowerCase());

  // 1. Read every member row.
  const rows = []; // { group, line, serial, tola, name, phone, age, parent }
  for (const g of GROUPS) {
    const ws = sheetOf(g.sheet);
    if (!ws) { console.error(`Sheet "${g.sheet}" not found. Sheets: ${wb.worksheets.map((w) => JSON.stringify(w.name)).join(", ")}`); process.exit(1); }
    const kids = g.key === "children";
    const head = ws.getRow(2).values.slice(1).map((h) => norm(cellText(h)));
    const want = kids ? ["si", "community", "name", "age", "parents name", "phone"] : ["si. no.", "name", "tola", "mobile number"];
    if (want.some((w, i) => head[i] !== w)) { console.error(`Columns of "${g.sheet}" not recognised:`, head); process.exit(1); }
    ws.eachRow((r, i) => {
      if (i < 3) return;
      const c = (n) => clean(cellText(r.getCell(n).value));
      const o = kids
        ? { tola: c(2), name: c(3), age: c(4), parent: c(5), phone: c(6) }
        : { tola: c(3), name: c(2), phone: c(4) };
      rows.push({ group: g.key, line: i, serial: Number(c(1)) || undefined, ...o });
    });
  }

  // 2. Optional children's CSV: compare with the sheet.
  const csvPath = opt("--children-csv");
  if (csvPath) {
    const all = parseCsv(fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "")).slice(2).filter((r) => r.some((x) => x.trim()));
    const csvRows = all.map((r, i) => ({ group: "children", line: `csv ${i + 3}`, serial: Number(r[0]) || undefined, tola: clean(r[1]), name: clean(r[2]), age: clean(r[3]), parent: clean(r[4]), phone: clean(r[5]) }));
    const sig = (x) => [flat(x.tola), norm(x.name), x.age, norm(x.parent), digits(x.phone)].join("|");
    const sheetKids = rows.filter((x) => x.group === "children" && x.name);
    const have = new Set(sheetKids.map(sig));
    const csvNamed = csvRows.filter((x) => x.name);
    const only = csvNamed.filter((x) => !have.has(sig(x)));
    const csvSet = new Set(csvNamed.map(sig));
    const missing = sheetKids.filter((x) => !csvSet.has(sig(x)));
    console.log(`children CSV: ${csvNamed.length} named rows vs ${sheetKids.length} in the sheet → ${only.length} only in CSV, ${missing.length} only in the sheet`);
    only.slice(0, 15).forEach((x) => console.log("  CSV only:", JSON.stringify([x.tola, x.name, x.age, x.parent, x.phone])));
    missing.slice(0, 15).forEach((x) => console.log("  sheet only:", JSON.stringify([x.tola, x.name, x.age, x.parent, x.phone])));
    if (only.length) rows.push(...only);
    else console.log("  the CSV has nothing the sheet lacks — not imported again.");
  }

  // 3. Group Status sheet, for the comparison below.
  const flags = {}; // code → {group:true}
  const st = sheetOf("Group Status");
  const flagTola = [];
  if (st) {
    const cols = { 6: "women", 7: "youth_boys", 8: "youth_girls", 9: "children" };
    st.eachRow((r, i) => {
      if (i < 5) return;
      const tola = clean(cellText(r.getCell(5).value));
      if (!tola) return;
      const code = TOLA[flat(tola)] || TOLA[flat(tola.replace(/bord$/i, "board"))];
      if (!code) { flagTola.push(tola); return; }
      flags[code] = {};
      for (const [n, g] of Object.entries(cols)) flags[code][g] = /^yes$/i.test(clean(cellText(r.getCell(Number(n)).value)));
    });
  }

  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 20000 }).connect();
  const db = client.db(dbName);
  const col = db.collection("group_members");
  const settlements = Object.fromEntries((await db.collection("settlements").find({}).toArray()).map((s) => [s.code, s.label]));
  const have = new Set((await col.find({ importKey: { $type: "string" } }, { projection: { importKey: 1 } }).toArray()).map((d) => d.importKey));
  const existing = await col.countDocuments({});

  // 4. Prepare.
  const skippedBlank = [], unmapped = {}, dupInFile = [], inDb = [], docs = [], seen = new Set();
  const now = new Date();
  for (const x of rows) {
    if (!x.name) { skippedBlank.push(x); continue; }
    const code = TOLA[flat(x.tola)];
    if (!code || !settlements[code]) { (unmapped[x.tola] ||= []).push(`${x.group} row ${x.line}`); continue; }
    const importKey = keyOf(x.group, code, x.name, x.phone, x.parent);
    if (seen.has(importKey)) { dupInFile.push(x); continue; }
    seen.add(importKey);
    if (have.has(importKey)) { inDb.push(x); continue; }
    const age = x.group === "children" && /^\d+$/.test(String(x.age)) ? Number(x.age) : undefined;
    docs.push({
      group: x.group, settlementCode: code, communityName: settlements[code], tolaAsTyped: x.tola,
      name: x.name, ...(x.phone ? { phone: x.phone } : {}),
      ...(x.group === "children" ? { ...(age === undefined ? {} : { age }), ...(x.parent ? { parentName: x.parent } : {}) } : {}),
      ...(x.serial ? { serial: x.serial } : {}),
      source: "import", importKey,
      history: [{ at: now, by: "Import", note: "Imported from the Group Data workbook" }],
      createdAt: now, updatedAt: now,
    });
  }

  // 5. Report.
  const tally = (list, f) => list.reduce((a, d) => ((a[f(d)] = (a[f(d)] || 0) + 1), a), {});
  console.log(`rows read: ${rows.length} | existing group members in the database: ${existing}`);
  console.log(`ready to add: ${docs.length} | already in the database: ${inDb.length} | duplicates inside the file: ${dupInFile.length} | skipped, blank name: ${skippedBlank.length}`);
  console.log("by group:", tally(docs, (d) => d.group));
  console.log("by community:", tally(docs, (d) => d.communityName));
  for (const g of GROUPS) console.log(`  ${g.label}:`, tally(docs.filter((d) => d.group === g.key), (d) => d.communityName));
  if (skippedBlank.length) console.log("blank-name rows:", tally(skippedBlank, (x) => `${x.group} / ${x.tola}`));
  dupInFile.forEach((x) => console.log(`  duplicate in file: ${x.group} row ${x.line}: ${x.name} (${x.tola})`));
  const noPhone = docs.filter((d) => !d.phone);
  console.log(`without a phone: ${noPhone.length}`, tally(noPhone, (d) => d.group));
  const oddPhone = docs.filter((d) => d.phone && digits(d.phone).length !== 10);
  console.log(`phone not 10 digits (kept as typed): ${oddPhone.length}`, oddPhone.map((d) => `${d.group}: ${d.name} "${d.phone}"`));
  const kidsNoAge = docs.filter((d) => d.group === "children" && d.age === undefined);
  console.log(`children without a readable age: ${kidsNoAge.length}`);
  const unm = Object.keys(unmapped);
  console.log(`UNMAPPED tolas: ${unm.length ? "" : "none"}`);
  unm.forEach((t) => console.log(`  "${t}" → ${unmapped[t].length} rows (${unmapped[t].slice(0, 3).join(", ")})`));
  flagTola.forEach((t) => console.log(`  Group Status tola not recognised: "${t}"`));
  // Group Status sheet vs the members read from the file.
  const present = {};
  for (const x of rows) if (x.name) { const c = TOLA[flat(x.tola)]; if (c) (present[c] ||= {})[x.group] = true; }
  const diffs = [];
  for (const [code, f] of Object.entries(flags)) for (const g of GROUPS) {
    const sheet = !!f[g.key], data = !!(present[code] && present[code][g.key]);
    if (sheet !== data) diffs.push(`${settlements[code] || code} / ${g.label}: Group Status says ${sheet ? "Yes" : "no"}, member sheets ${data ? "have" : "have no"} members`);
  }
  console.log(`Group Status sheet vs member sheets: ${diffs.length ? diffs.length + " difference(s)" : "agree"}`);
  diffs.forEach((d) => console.log("  -", d));
  console.log("(In the app the status matrix is derived from the members, so it follows the member sheets.)");

  if (!APPLY) { console.log("\nDRY RUN — nothing written. Add --apply --confirm-host " + host + " to import."); await client.close(); return; }

  await col.createIndex({ importKey: 1 }, { unique: true, partialFilterExpression: { importKey: { $type: "string" } } });
  const res = docs.length
    ? await col.bulkWrite(docs.map((d) => ({ updateOne: { filter: { importKey: d.importKey }, update: { $setOnInsert: d }, upsert: true } })), { ordered: false })
    : { upsertedCount: 0 };
  console.log(`\nAPPLIED: ${res.upsertedCount} members added, ${docs.length - res.upsertedCount} already there.`);
  await client.close();
})().catch((e) => { console.error("FAILED:", e.stack || e.message); process.exit(1); });
