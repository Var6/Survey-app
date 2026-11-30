/* eslint-disable @typescript-eslint/no-require-imports -- a plain CommonJS node script, like the others in scripts/ */
/**
 * One-off correction (30 Nov 2026, approved by the Director): move the CM
 * monthly reports that carry the month they were FILED in to the month of the
 * WORK they cover. The list is the MONTH CHANGE review of the live data: 20
 * moves, oldest first within each author, so every target month is already
 * free when its report arrives.
 *
 *   node scripts/fix-monthly-months.cjs                              dry run: checks every move, writes nothing
 *   node scripts/fix-monthly-months.cjs --apply --confirm-host <host>
 *                                                                    write; <host> must be exactly the host printed on the first line
 *   add  --uri mongodb://127.0.0.1:27017 --db janman_test  to use another database (default: .env.local)
 *
 * Each move goes through changeReportMonth (lib/monthly/office-change.ts), the
 * same function as the MIS / Director "Change month" button, so ids, deadlines,
 * lateness, the dashboard snapshot, history, audit and the author's
 * notification are exactly what the app does. An EMPTY draft in a target month
 * is removed by that function (CMM-2026-10-af12, CMM-2026-09-M01-af13); this
 * script deletes nothing itself.
 *
 * Safety:
 *  - every report is found by its CURRENT reportId, and its author (mobiliser
 *    code + user-id tail) and current month must match, or nothing runs;
 *  - the whole list is first played through in memory with the app's rules; an
 *    author whose chain would be refused part way is held back entirely
 *    (today: Ranjan, until the duplicate CMM-2026-09-M02 is resolved);
 *  - before --apply, a JSON backup of every report it will touch (and the empty
 *    drafts) goes to private/monthly-backup-<timestamp>.json (git-ignored);
 *  - it stops at the first refusal and prints what was done;
 *  - safe to run again: a move already made (seen in the report's history) is
 *    skipped.
 * The dry run calls changeReportMonth with dryRun, which computes the dashboard
 * (reads only; the app's ensureIndexes may create missing indexes).
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const APPLY = args.includes("--apply");

if (args.includes("--help") || args.includes("-h")) {
  console.log(fs.readFileSync(__filename, "utf8").split("*/")[0]);
  process.exit(0);
}

const env = {};
try {
  for (const l of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
    if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {
  /* no .env.local: --uri is then required */
}
process.env.MONGODB_URI = opt("--uri") || env.MONGODB_URI || "";
process.env.MONGODB_DB = opt("--db") || env.MONGODB_DB || "janman_survey";
if (!process.env.MONGODB_URI) {
  console.error("No database: add MONGODB_URI to .env.local or pass --uri");
  process.exit(1);
}

/** Host part of a connection string, without credentials ("cluster0.x.mongodb.net", "h1:27017,h2:27017"). */
function hostOf(uri) {
  const rest = uri.replace(/^[a-z+]+:\/\//i, "");
  const authority = rest.split(/[/?]/)[0];
  return authority.slice(authority.lastIndexOf("@") + 1);
}
const HOST = hostOf(process.env.MONGODB_URI);
const DB = process.env.MONGODB_DB;
console.log(`target: ${HOST} / ${DB}  mode: ${APPLY ? "APPLY" : "DRY RUN"}`);
if (APPLY && opt("--confirm-host") !== HOST) {
  console.error(`Refusing to write: add  --confirm-host ${HOST}  (exactly the host above) to apply.`);
  process.exit(1);
}

const ACTOR = { name: "Month correction (approved by Director)", role: "director" };

/* The correction list (findings: MONTH CHANGE → EXECUTION ORDER). Per author,
   oldest first. Nitish runs before Nisha and Uday before Ranjan: they share a
   mobiliser code, and the first author in a month keeps the plain id. Ranjan
   is last because his chain waits on a decision (CMM-2026-09-M02).
   from = current reportId, month = its current month, to = month of work,
   expect = the id the app's rule should give it. */
const AUTHORS = {
  Nitish: { code: "M01", tail: "ad53" },
  Uday: { code: "M02", tail: "ad54" },
  Shahbaz: { code: "M03", tail: "ad55" },
  Imran: { code: "M04", tail: "ad56" },
  Indrajeet: { code: "M05", tail: "ad57" },
  Nisha: { code: "M01", tail: "af13" },
  Ranjan: { code: "M02", tail: "af12" },
};
const MOVES = [
  ["Nitish", "CMM-2026-08-M01", "2026-08", "2026-07", "CMM-2026-07-M01"],
  ["Nitish", "CMM-2026-09-M01", "2026-09", "2026-08", "CMM-2026-08-M01"],
  ["Nitish", "CMM-2026-10-M01", "2026-10", "2026-09", "CMM-2026-09-M01"],
  ["Uday", "CMM-2026-08-M02", "2026-08", "2026-07", "CMM-2026-07-M02"],
  ["Shahbaz", "CMM-2026-08-M03", "2026-08", "2026-07", "CMM-2026-07-M03"],
  ["Shahbaz", "CMM-2026-09-M03", "2026-09", "2026-08", "CMM-2026-08-M03"],
  ["Shahbaz", "CMM-2026-10-M03", "2026-10", "2026-09", "CMM-2026-09-M03"],
  ["Shahbaz", "CMM-2026-11-M03", "2026-11", "2026-10", "CMM-2026-10-M03"],
  ["Imran", "CMM-2026-09-M04", "2026-09", "2026-08", "CMM-2026-08-M04"],
  ["Imran", "CMM-2026-10-M04", "2026-10", "2026-09", "CMM-2026-09-M04"],
  ["Imran", "CMM-2026-11-M04", "2026-11", "2026-10", "CMM-2026-10-M04"],
  ["Indrajeet", "CMM-2026-08-M05", "2026-08", "2026-07", "CMM-2026-07-M05"],
  ["Indrajeet", "CMM-2026-09-M05", "2026-09", "2026-08", "CMM-2026-08-M05"],
  ["Indrajeet", "CMM-2026-10-M05", "2026-10", "2026-09", "CMM-2026-09-M05"],
  ["Indrajeet", "CMM-2026-11-M05", "2026-11", "2026-10", "CMM-2026-10-M05"],
  ["Nisha", "CMM-2026-09-af13", "2026-09", "2026-08", "CMM-2026-08-M01-af13"],
  ["Nisha", "CMM-2026-10-af13", "2026-10", "2026-09", "CMM-2026-09-M01-af13"], // removes the empty draft CMM-2026-09-M01-af13
  ["Ranjan", "CMM-2026-09-af12", "2026-09", "2026-08", "CMM-2026-08-M02"],
  ["Ranjan", "CMM-2026-10-M02", "2026-10", "2026-09", "CMM-2026-09-M02"], // needs the duplicate CMM-2026-09-M02 resolved first
  ["Ranjan", "CMM-2026-11-M02", "2026-11", "2026-10", "CMM-2026-10-M02"], // removes the empty draft CMM-2026-10-af12
].map(([author, from, month, to, expect], i) => ({ step: i + 1, author, ...AUTHORS[author], from, month, to, expect }));

/** Empty drafts the moves clear out of the way (removed by changeReportMonth, backed up here). */
const EMPTY_DRAFTS = [
  { reportId: "CMM-2026-10-af12", author: "Ranjan", tail: "af12" },
  { reportId: "CMM-2026-09-M01-af13", author: "Nisha", tail: "af13" },
];

/** Not touched by this script — printed at the end. */
const NEEDS_DECISION = [
  ["CMM-2026-09-M02", "Ranjan: the shorter first copy of CMM-2026-10-M02 (same second, 5 Oct). Back up and delete if the PM agrees — Ranjan's moves wait for it."],
  ["CMM-2026-09-M12", "Satish (account from 24 Oct): an earlier copy of the approved CMM-2026-10-M12. Back up and delete (Director)."],
  ["PMM-2026-08", "Vishwajeet: plan says \"Aug\", so July work — but PMM-2026-07 (empty, returned) holds July and PM ids have no author suffix."],
  ["PMM-2026-07", "Empty, returned, made on launch day. Delete it first if PMM-2026-08 is to move to July."],
  ["MISM-2026-09", "Sheela to decide: data review on 2 Sep suggests August work, but MISM-2026-08 already exists."],
  ["MISM-2026-11", "Empty draft for a month that has not ended; harmless (becomes Sheela's November draft). Delete only for tidiness."],
];

const { createJiti } = require(path.join(ROOT, "node_modules", "jiti"));
const jiti = createJiti(__filename, { fsCache: false, moduleCache: false, alias: { "@": ROOT } });
const { BSON } = require(path.join(ROOT, "node_modules", "mongodb"));

const istDate = (d) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const tailOf = (id) => String(id).slice(-4);

/* Same rules as office-change.ts, used only to play the whole list through
   in memory before anything is written; every real decision is made by
   changeReportMonth itself. */
const isEmptyValue = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
function isEmptyDraft(d) {
  if (d.status !== "draft" || d.submittedAt) return false;
  if (Object.values(d.data || {}).some((v) => !isEmptyValue(v))) return false;
  if (Object.values(d.certification || {}).some(Boolean)) return false;
  return (d.settlements || []).every((s) => s.status === "green" && !s.reason && !s.corrective);
}

(async () => {
  const models = jiti(path.join(ROOT, "lib/models.ts"));
  const { changeReportMonth } = jiti(path.join(ROOT, "lib/monthly/office-change.ts"));
  const { monthKey, monthLabel } = jiti(path.join(ROOT, "lib/monthly/month.ts"));
  const { monthlyReportId, MONTHLY_VARIANTS } = jiti(path.join(ROOT, "lib/monthly/variants.ts"));
  const col = await models.monthlyReportsCol();
  const users = await models.usersCol();

  /* 1. Find every report and check it is the one reviewed. */
  const problems = [];
  const claimed = new Set();
  for (const mv of MOVES) {
    const done = await col.findOne({
      history: { $elemMatch: { action: "month_changed", fromReportId: mv.from, toMonth: mv.to } },
    });
    if (done && tailOf(done.programmeManagerId) === mv.tail) {
      mv.done = done;
      claimed.add(String(done._id));
    }
  }
  for (const mv of MOVES) {
    if (mv.done) continue;
    const doc = await col.findOne({ reportId: mv.from });
    const where = `step ${mv.step} ${mv.from} (${mv.author})`;
    if (!doc) { problems.push(`${where}: not found`); continue; }
    if (claimed.has(String(doc._id))) { problems.push(`${where}: that id now belongs to a report this script already moved`); continue; }
    if (doc.authorRole !== "cm") problems.push(`${where}: not a CM report (authorRole ${doc.authorRole})`);
    if (tailOf(doc.programmeManagerId) !== mv.tail) problems.push(`${where}: author is …${tailOf(doc.programmeManagerId)}, expected …${mv.tail}`);
    const u = await users.findOne({ _id: doc.programmeManagerId }, { projection: { mobiliserCode: 1, name: 1 } });
    if (!u) problems.push(`${where}: author account not found`);
    else if (u.mobiliserCode !== mv.code) problems.push(`${where}: author ${u.name} has code ${u.mobiliserCode || "(none)"}, expected ${mv.code}`);
    if (monthKey(doc.monthStart) !== mv.month) problems.push(`${where}: is for ${monthKey(doc.monthStart)}, expected ${mv.month}`);
    mv.doc = doc;
  }
  const drafts = [];
  for (const e of EMPTY_DRAFTS) {
    const d = await col.findOne({ reportId: e.reportId });
    if (!d) continue; // already gone
    // On a re-run the id may now belong to a report a move gave it (the draft
    // itself was removed by that move): nothing to check.
    if ((d.history || []).some((h) => h.action === "month_changed" && h.toReportId === e.reportId)) continue;
    if (tailOf(d.programmeManagerId) !== e.tail || !isEmptyDraft(d)) {
      problems.push(`${e.reportId} (${e.author}) is no longer an empty draft of that author (status ${d.status}) — review it before running this`);
    }
    drafts.push(d);
  }
  if (problems.length) {
    console.error("\nSTOP — these reports are not as reviewed; nothing was written:");
    problems.forEach((p) => console.error("  -", p));
    process.exit(1);
  }

  /* 2. Play the list through in memory. An author whose chain is refused part
        way is held back entirely, so no chain is left half moved. */
  const all = await col.find({}, { projection: { dashboard: 0 } }).toArray();
  const held = new Map(); // author -> reason
  let sim;
  let simState;
  for (;;) {
    const state = new Map(all.map((d) => [String(d._id), { ...d, month: monthKey(d.monthStart) }]));
    sim = new Map();
    let newHold = false;
    for (const mv of MOVES) {
      if (mv.done || held.has(mv.author)) continue;
      const me = state.get(String(mv.doc._id));
      const pm = String(me.programmeManagerId);
      const there = [...state.values()].filter((d) => String(d.programmeManagerId) === pm && d.month === mv.to && String(d._id) !== String(me._id));
      const blocking = there.filter((d) => !isEmptyDraft(d));
      let refusal = blocking.length ? `${monthLabel(mv.to)} already has ${blocking[0].reportId} (${blocking[0].status})` : null;
      let toId;
      if (!refusal) {
        const ignore = new Set([String(me._id), ...there.map((d) => String(d._id))]);
        const holder = (id) => [...state.values()].find((d) => d.reportId === id && !ignore.has(String(d._id)));
        const [y, m] = mv.to.split("-").map(Number);
        const base = monthlyReportId(MONTHLY_VARIANTS.cm, y, m, mv.code);
        const fallback = monthlyReportId(MONTHLY_VARIANTS.cm, y, m, `${mv.code}-${mv.tail}`);
        const bh = holder(base);
        if (!bh) toId = base;
        else if (String(bh.programmeManagerId) === pm) refusal = `${base} already exists for this author`;
        else if (!holder(fallback)) toId = fallback;
        else refusal = `both ${base} and ${fallback} are taken`;
      }
      if (refusal) {
        held.set(mv.author, `step ${mv.step} ${mv.from} → ${monthLabel(mv.to)}: ${refusal}`);
        newHold = true;
        break;
      }
      there.forEach((d) => state.delete(String(d._id)));
      me.reportId = toId;
      me.month = mv.to;
      sim.set(mv.step, { toId, removed: there.map((d) => d.reportId) });
    }
    if (!newHold) {
      simState = state;
      break;
    }
  }

  const todo = MOVES.filter((mv) => !mv.done && !held.has(mv.author));
  const mismatch = todo.filter((mv) => sim.get(mv.step).toId !== mv.expect);

  /* 3. The plan. */
  console.log(`\nPLAN — ${MOVES.length} moves (${MOVES.filter((m) => m.done).length} already done, ${todo.length} to do, ${MOVES.length - todo.length - MOVES.filter((m) => m.done).length} held)`);
  for (const mv of MOVES) {
    const head = `${String(mv.step).padStart(2)}. ${mv.author.padEnd(9)} ${mv.from.padEnd(18)} ${monthLabel(mv.month).padEnd(14)} → ${monthLabel(mv.to).padEnd(14)}`;
    if (mv.done) { console.log(`${head} already done (now ${mv.done.reportId})`); continue; }
    if (held.has(mv.author)) { console.log(`${head} HELD — ${held.get(mv.author)}`); continue; }
    const s = sim.get(mv.step);
    const d = mv.doc;
    const filed = istDate(d.createdAt || d._id.getTimestamp());
    const extra = [
      d.status,
      `filed ${filed}`,
      d.deadlineAt ? `late ${!!d.late}` : "no deadline stored (stays so)",
      s.removed.length ? `removes empty draft ${s.removed.join(", ")}` : "",
      s.toId !== mv.expect ? `EXPECTED ${mv.expect}` : "",
    ].filter(Boolean);
    console.log(`${head} ${s.toId}  [${extra.join("; ")}]`);
  }
  if (mismatch.length) {
    console.error(`\n${mismatch.length} new id(s) differ from the reviewed list (marked EXPECTED) — --apply refuses to run until this is understood.`);
    if (APPLY) process.exit(1);
  }

  const reasonFor = (mv) =>
    `Month label corrected: report filed ${istDate(mv.doc.createdAt || mv.doc._id.getTimestamp())} covers the work of ${monthLabel(mv.to)}`;
  const expected = (mv) => (mv.doc.updatedAt ? { expectedUpdatedAt: new Date(mv.doc.updatedAt).toISOString() } : {});
  const describe = (r) =>
    `${r.from.reportId} → ${r.to.reportId}` +
    (r.removedEmptyDraft ? `, removes ${r.removedEmptyDraft}` : "") +
    (r.late === null || r.late === undefined ? "" : `, late ${r.late}`);

  /* 4a. DRY RUN: ask changeReportMonth about every move as the data stands now.
         A later step in a chain is refused today because the earlier step has
         not run yet — that is expected and shown as "waits". */
  if (!APPLY) {
    console.log("\nCHECK with changeReportMonth (dry run, as the data stands now):");
    let unexpected = 0;
    for (const mv of todo) {
      const earlierIds = new Set(todo.filter((o) => o.step < mv.step).map((o) => o.from));
      try {
        const r = await changeReportMonth(ACTOR, String(mv.doc._id), mv.to, reasonFor(mv), { ...expected(mv), dryRun: true });
        const later = r.to.reportId !== sim.get(mv.step).toId ? ` (after the earlier steps: ${sim.get(mv.step).toId})` : "";
        console.log(`  ${String(mv.step).padStart(2)}. ok      ${describe(r)}${later}`);
      } catch (e) {
        const named = (e.message.match(/[A-Z]{3,4}-\d{4}-\d{2}(?:-[A-Za-z0-9]+)*/g) || []).filter((id) => id !== mv.from);
        if (e.status === 409 && named.length && named.some((id) => earlierIds.has(id))) {
          console.log(`  ${String(mv.step).padStart(2)}. waits   ${e.message.replace(/\s+Move that.*$/, "")} — an earlier step moves it first`);
        } else {
          unexpected++;
          console.log(`  ${String(mv.step).padStart(2)}. REFUSED ${e.status || ""} ${e.message}`);
        }
      }
    }
    if (unexpected) console.log(`\n${unexpected} move(s) refused for a reason the list does not explain — --apply would stop at the first of them.`);
    await printEnd(simState, drafts);
    console.log("\nDRY RUN — nothing written. Add --apply --confirm-host " + HOST + " to write.");
    // Non-zero when --apply would refuse, so a check in a shell sees it.
    process.exit(unexpected || mismatch.length ? 2 : 0);
  }

  /* 4b. APPLY. Backup first, then one move at a time; stop at the first refusal. */
  if (!todo.length) {
    console.log("\nNothing to do.");
    await printEnd(null, drafts);
    process.exit(0);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(ROOT, "private", `monthly-backup-${stamp}.json`);
  const full = await col.find({ _id: { $in: [...todo.map((mv) => mv.doc._id), ...drafts.map((d) => d._id)] } }).toArray();
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.writeFileSync(
    backupPath,
    BSON.EJSON.stringify(
      {
        at: new Date(),
        target: { host: HOST, db: DB },
        plan: todo.map((mv) => ({ step: mv.step, _id: mv.doc._id, from: mv.from, to: mv.to, expect: mv.expect })),
        held: Object.fromEntries(held),
        reports: full,
      },
      null,
      1,
      { relaxed: false }
    )
  );
  console.log(`\nbackup: ${backupPath} (${full.length} reports)`);

  const doneNow = [];
  for (const mv of todo) {
    const opts = expected(mv);
    try {
      // Check the id first, then write; nothing is written if they differ.
      const pre = await changeReportMonth(ACTOR, String(mv.doc._id), mv.to, reasonFor(mv), { ...opts, dryRun: true });
      if (pre.to.reportId !== mv.expect) throw new Error(`would become ${pre.to.reportId}, expected ${mv.expect}`);
      const r = await changeReportMonth(ACTOR, String(mv.doc._id), mv.to, reasonFor(mv), opts);
      doneNow.push(mv);
      console.log(`  ${String(mv.step).padStart(2)}. moved   ${describe(r)}`);
    } catch (e) {
      console.error(`  ${String(mv.step).padStart(2)}. REFUSED ${mv.from} → ${monthLabel(mv.to)}: ${e.message}`);
      console.error(`\nSTOPPED at step ${mv.step}. Moved ${doneNow.length} of ${todo.length}: ${doneNow.map((m) => `${m.from}→${m.expect}`).join(", ") || "none"}.`);
      console.error(`Run again (dry run first) after fixing the cause; moves already made are skipped. Backup: ${backupPath}`);
      process.exit(1);
    }
  }
  console.log(`\nAPPLIED: ${doneNow.length} moves.`);
  await printEnd(null, drafts);
  process.exit(0);

  /** Duplicates per author and month (simulated end state on a dry run, the database after --apply), then the open decisions. */
  async function printEnd(state, draftsSeen) {
    const docs = state ? [...state.values()] : (await col.find({}, { projection: { reportId: 1, programmeManagerId: 1, monthStart: 1, status: 1 } }).toArray()).map((d) => ({ ...d, month: monthKey(d.monthStart) }));
    const by = new Map();
    for (const d of docs) {
      const k = `${d.programmeManagerId}|${d.month}`;
      by.set(k, [...(by.get(k) || []), d]);
    }
    const dups = [...by.values()].filter((v) => v.length > 1);
    console.log(`\n${state ? "After this run (simulated)" : "Now"}: ${dups.length} author-month(s) with more than one report${dups.length ? ":" : ""}`);
    dups.forEach((v) => console.log("  -", v.map((d) => `${d.reportId} (${d.status})`).join(" + ")));
    // After --apply, list only drafts still there (the moves remove theirs).
    const stillThere = state
      ? draftsSeen
      : (await col.find({ _id: { $in: draftsSeen.map((d) => d._id) } }, { projection: { reportId: 1 } }).toArray());
    if (stillThere.length) console.log(`Empty drafts ${state ? "in the way (removed by the move into their month)" : "still present"}: ${stillThere.map((d) => d.reportId).join(", ")}`);
    console.log("\nNEEDS A DECISION (not touched by this script):");
    for (const [id, why] of NEEDS_DECISION) {
      const d = await col.findOne({ reportId: id }, { projection: { status: 1 } });
      console.log(`  - ${id} ${d ? `(${d.status})` : "(not found)"}: ${why}`);
    }
    if (held.size) {
      console.log("\nHELD (whole chain left as it is):");
      for (const [author, why] of held) console.log(`  - ${author}: ${why}`);
    }
  }
})().catch((e) => {
  console.error("FAILED:", e.stack || e.message);
  process.exit(1);
});
