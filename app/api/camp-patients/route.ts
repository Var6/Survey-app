import { ObjectId } from "mongodb";
import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { campPatientsCol, ensureIndexes, meetingRecordsCol, type CampPatientDoc } from "@/lib/models";
import { PATIENT_TOTALS_GROUP, buildPatientFilter, publicCampPatient, readPatientFields } from "@/lib/camp-patients";
import { audit } from "@/lib/audit";
import { oidOr400 } from "@/lib/schedule";

export const runtime = "nodejs";

/**
 * People seen at a camp. MIS, Programme Manager and Director read all of them; a CM
 * reads only the patients of their own communities.
 *   ?campId=  one camp · ?unlinked=1  patients not yet attached to a camp
 *   ?settlement= ?q= ?followUp=1 ?highRisk=1 ?closed=1 · ?page= &pageSize=
 *   ?counts=1  → { byCamp: { <campId>: patients }, unlinked }  (for the camp cards)
 */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const p = new URL(req.url).searchParams;
    const col = await campPatientsCol();

    if (p.get("counts") === "1") {
      const rows = await col
        .aggregate<{ _id: ObjectId | null; n: number }>([
          { $match: buildPatientFilter(user, new URLSearchParams(), { base: true }) },
          { $group: { _id: { $ifNull: ["$campRecordId", null] }, n: { $sum: 1 } } },
        ])
        .toArray();
      const byCamp: Record<string, number> = {};
      let unlinked = 0;
      for (const r of rows) {
        if (r._id) byCamp[String(r._id)] = r.n;
        else unlinked += r.n;
      }
      return json({ byCamp, unlinked });
    }

    const filter = buildPatientFilter(user, p);
    const page = Math.max(Number(p.get("page")) || 1, 1);
    const pageSize = Math.min(Math.max(Number(p.get("pageSize")) || 100, 1), 200);
    const [docs, total, sum] = await Promise.all([
      col.find(filter).sort({ sourceSheet: 1, serial: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
      col.countDocuments(filter),
      // Totals for the whole camp / scope — not changed by the search box or the chips.
      col.aggregate<{ patients: number; followUp: number; highRisk: number; closed: number; completed: number }>([
        { $match: buildPatientFilter(user, p, { base: true }) },
        { $group: PATIENT_TOTALS_GROUP },
      ]).toArray(),
    ]);
    const t = sum[0];
    // Unlinked view: which sheets still wait for a camp (for "attach all of a sheet").
    const sheets = p.get("unlinked") === "1" ? (await col.distinct("sourceSheet", buildPatientFilter(user, p, { base: true }))).sort() : undefined;
    return json({
      patients: docs.map(publicCampPatient),
      total,
      page,
      pageSize,
      pages: Math.max(Math.ceil(total / pageSize), 1),
      ...(sheets ? { sheets } : {}),
      summary: { patients: t?.patients ?? 0, followUp: t?.followUp ?? 0, highRisk: t?.highRisk ?? 0, closed: t?.closed ?? 0, completed: t?.completed ?? 0 },
    });
  } catch (e) {
    return handleError(e);
  }
}

/** MIS and Director add a patient to a camp. */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("director", "mis");
    await ensureIndexes();
    const body = await readJson<Record<string, unknown>>(req);
    const camp = await (await meetingRecordsCol()).findOne({ _id: oidOr400(String(body.campId ?? ""), "camp id"), kind: "camp" });
    if (!camp) throw new HttpError(404, "Camp report not found");
    if (!camp.settlementCode) throw new HttpError(400, "This camp report has no community");
    const f = readPatientFields({ completed: false, followUpRequired: false, caseClosed: false, ...body });
    if (!f.set.name) throw new HttpError(400, "Write the patient's name");

    const col = await campPatientsCol();
    const last = await col.find({ campRecordId: camp._id }).sort({ serial: -1 }).limit(1).toArray();
    const now = new Date();
    const doc: CampPatientDoc = {
      campRecordId: camp._id,
      settlementCode: camp.settlementCode,
      communityName: camp.communityName,
      sourceSheet: "app",
      serial: (last[0]?.serial ?? 0) + 1,
      ...(f.set as Pick<CampPatientDoc, "name" | "completed" | "followUpRequired" | "caseClosed">),
      source: "app",
      ...(camp.cmId ? { cmId: camp.cmId } : {}),
      history: [{ at: now, by: user.name, note: "Added" }],
      createdAt: now,
      updatedAt: now,
    };
    const res = await col.insertOne(doc);
    await audit({
      actor: user,
      action: "camp_patient.created",
      entityType: "camp_patient",
      entityId: String(res.insertedId),
      ref: `${camp.communityName} ${camp.meetingDate}`,
      summary: "Camp patient added",
      meta: { fields: f.keys },
    });
    return json({ patient: publicCampPatient({ ...doc, _id: res.insertedId }) }, 201);
  } catch (e) {
    return handleError(e);
  }
}
