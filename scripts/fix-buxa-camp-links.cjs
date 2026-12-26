/* One-off office correction (26 Dec 2026, "Application (2)" requests 1 and 2).
 *
 * 1. Buxa Ghat support records: imported rows were credited to Yash only because
 *    Yash's profile held Buxa Ghat. Indrajeet is the Buxa Ghat mobiliser, so:
 *      - Indrajeet's communities  -> buxa_ghat, maha_dalit_tola (where he files)
 *      - Yash's communities       -> buxa_ghat removed
 *      - every Buxa Ghat support record credited to Yash -> Indrajeet
 * 2. Camp patient sheets left unlinked by the import are attached to their camps:
 *      Kalijaan                     -> Kalijaan Naya Tola camp, 10 Oct
 *      Muzffar Ahmed Nagar          -> Loot Mohalla camp, 6 Oct
 *      Muzaffar Ahemad nagar-21-dec -> Loot Mohalla camp, 21 Dec
 *    and Loot Maholla Eye Camp SI 20 (no name in the sheet) is added.
 *
 * Dry run by default. --apply needs --confirm-host <host>. Safe to re-run.
 */
const path = require("path");
const fs = require("fs");
const ROOT = path.join(__dirname, "..");
const { MongoClient, ObjectId } = require(path.join(ROOT, "node_modules", "mongodb"));

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const confirm = args[args.indexOf("--confirm-host") + 1];
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || "janman_survey";
const host = (uri.match(/@([^/?]+)/) || [])[1];

const CAMPS = [
  { sheet: "Kalijaan", camp: "6b27b7c0732afc0b473acdac", code: "kalijaan_naya_tola", label: "Kalijaan Naya Tola" },
  { sheet: "Muzffar Ahmed Nagar", camp: "6aeb0f9db34fcbfa9bd66847", code: "loot_mohalla", label: "Loot Mohalla" },
  { sheet: "Muzaffar Ahemad nagar-21-dec", camp: "6b2ce7a8beaf310f3d29608b", code: "loot_mohalla", label: "Loot Mohalla" },
];
const LOOT_EYE_CAMP = "6b27fc0e6299e52572f0c6cc";

(async () => {
  console.log(`target: ${host} / ${dbName}  mode: ${apply ? "APPLY" : "DRY RUN"}`);
  if (apply && confirm !== host) {
    console.error(`--apply needs --confirm-host ${host}`);
    process.exit(1);
  }
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const now = new Date();
  const users = db.collection("users");
  const yash = await users.findOne({ role: "cm", name: "Yash" });
  const ind = await users.findOne({ role: "cm", name: "Indrajeet" });
  if (!yash || !ind) throw new Error("Yash or Indrajeet not found");

  // 1. Buxa Ghat
  const sr = db.collection("support_records");
  const toMove = await sr.countDocuments({ settlementCode: "buxa_ghat", cmId: yash._id });
  console.log(`Indrajeet communities: ${JSON.stringify(ind.communities)} -> ["buxa_ghat","maha_dalit_tola"]`);
  console.log(`Yash communities: ${JSON.stringify(yash.communities)} -> without buxa_ghat`);
  console.log(`Buxa Ghat support records credited to Yash -> Indrajeet: ${toMove}`);
  if (apply) {
    await users.updateOne({ _id: ind._id }, { $addToSet: { communities: { $each: ["buxa_ghat", "maha_dalit_tola"] } }, $set: { updatedAt: now } });
    await users.updateOne({ _id: yash._id }, { $pull: { communities: "buxa_ghat" }, $set: { updatedAt: now } });
    const r = await sr.updateMany(
      { settlementCode: "buxa_ghat", cmId: yash._id },
      {
        $set: { cmId: ind._id, cmName: ind.name, cmInferred: true, updatedAt: now },
        $push: { history: { at: now, by: "Office correction", note: "Mobiliser changed: Buxa Ghat records belong to Indrajeet" } },
      },
    );
    console.log(`  moved ${r.modifiedCount}`);
  }

  // 2. Camp patients
  const cp = db.collection("camp_patients");
  const meetings = db.collection("meeting_records");
  for (const c of CAMPS) {
    const camp = await meetings.findOne({ _id: new ObjectId(c.camp), kind: "camp" });
    if (!camp || camp.settlementCode !== c.code) throw new Error(`camp ${c.camp} not found or wrong community`);
    const n = await cp.countDocuments({ sourceSheet: c.sheet, campRecordId: { $exists: false } });
    console.log(`[${c.sheet}] unlinked ${n} -> ${c.label} camp ${camp.meetingDate} (${camp.totalParticipants ?? "?"} participants)`);
    if (apply && n) {
      const r = await cp.updateMany(
        { sourceSheet: c.sheet, campRecordId: { $exists: false } },
        {
          $set: { campRecordId: camp._id, settlementCode: c.code, communityName: c.label, updatedAt: now },
          $push: { history: { at: now, by: "Office correction", note: `Attached to the ${c.label} camp of ${camp.meetingDate}` } },
        },
      );
      console.log(`  attached ${r.modifiedCount}`);
    }
  }

  const si20 = await cp.findOne({ sourceSheet: "Loot Maholla Eye Caamp", serial: 20 });
  console.log(`Loot Maholla Eye Camp SI 20: ${si20 ? "already present" : "to add"}`);
  if (apply && !si20) {
    await cp.insertOne({
      importKey: "loot-eye-si20-office",
      campRecordId: new ObjectId(LOOT_EYE_CAMP),
      serial: 20,
      name: "Name not recorded",
      phone: "9955507313",
      sex: "M",
      issue: "Medicine",
      followUpRequired: true,
      completed: false,
      caseClosed: false,
      communityAsTyped: "Muzaffer Nager",
      communityName: "Loot Mohalla",
      settlementCode: "loot_mohalla",
      source: "import",
      sourceSheet: "Loot Maholla Eye Caamp",
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, by: "Office correction", note: "Added SI 20 (no name in the sheet)" }],
    });
    console.log("  added");
  }

  if (apply) {
    await db.collection("audit_log").insertOne({
      at: now,
      actorName: "Office correction script",
      actorRole: "director",
      action: "correction",
      entityType: "support_record",
      summary: `Buxa Ghat mobiliser set to Indrajeet (${toMove} support records); camp sheets attached; Loot eye SI 20 added`,
    });
  }
  await client.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
