import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { campPatientsCol, meetingRecordsCol } from "@/lib/models";
import { audit } from "@/lib/audit";
import { clip, oidOr400 } from "@/lib/schedule";

export const runtime = "nodejs";

/**
 * MIS / Director: attach every unlinked patient of one source sheet to a camp
 * report ({ campId, sourceSheet }). The patients take the camp's community.
 * Only patients with no camp yet are touched; already-linked patients stay put.
 */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("director", "mis");
    const body = await readJson<Record<string, unknown>>(req);
    const sheet = clip(body.sourceSheet, 120);
    if (!sheet) throw new HttpError(400, "Choose the sheet to attach");
    const camp = await (await meetingRecordsCol()).findOne({ _id: oidOr400(String(body.campId ?? ""), "camp id"), kind: "camp" });
    if (!camp || !camp.settlementCode) throw new HttpError(404, "Camp report not found");

    const now = new Date();
    const res = await (await campPatientsCol()).updateMany(
      { sourceSheet: sheet, campRecordId: { $exists: false } },
      {
        $set: { campRecordId: camp._id, settlementCode: camp.settlementCode, communityName: camp.communityName, updatedAt: now },
        $push: { history: { at: now, by: user.name, note: "Edited: camp" } },
      } as never
    );
    await audit({
      actor: user,
      action: "camp_patient.attached",
      entityType: "meeting_record",
      entityId: String(camp._id),
      ref: `${camp.communityName} ${camp.meetingDate}`,
      summary: `${res.modifiedCount} unlinked patients attached to the camp`,
      meta: { fields: ["camp"], count: res.modifiedCount },
    });
    return json({ attached: res.modifiedCount });
  } catch (e) {
    return handleError(e);
  }
}
