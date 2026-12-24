import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { campPatientsCol, meetingRecordsCol } from "@/lib/models";
import { publicCampPatient, readPatientFields } from "@/lib/camp-patients";
import { audit } from "@/lib/audit";
import { oidOr400 } from "@/lib/schedule";

export const runtime = "nodejs";

async function load(id: string) {
  const r = await (await campPatientsCol()).findOne({ _id: oidOr400(id, "patient id") });
  if (!r) throw new HttpError(404, "Patient not found");
  return r;
}

/**
 * MIS and Director edit any field; the Programme Manager may edit too. Sending
 * `campId` moves the patient to another camp of the same community (a patient not
 * yet linked to any camp may be attached to any camp, and takes that camp's community).
 * History and the audit trail record which fields changed — never the values.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const r = await load((await ctx.params).id);
    const body = await readJson<Record<string, unknown>>(req);
    const f = readPatientFields(body);
    const set: Record<string, unknown> = { ...f.set };
    const keys: string[] = [...f.keys];

    if (body.campId !== undefined) {
      const camp = await (await meetingRecordsCol()).findOne({ _id: oidOr400(String(body.campId), "camp id"), kind: "camp" });
      if (!camp || !camp.settlementCode) throw new HttpError(404, "Camp report not found");
      if (String(camp._id) !== String(r.campRecordId ?? "")) {
        if (r.campRecordId && r.settlementCode !== camp.settlementCode) {
          throw new HttpError(400, "A patient can only be moved to another camp of the same community");
        }
        set.campRecordId = camp._id;
        set.settlementCode = camp.settlementCode;
        set.communityName = camp.communityName;
        keys.push("camp");
      }
    }
    if (!keys.length) throw new HttpError(400, "Nothing to change");

    const now = new Date();
    set.updatedAt = now;
    const col = await campPatientsCol();
    await col.updateOne(
      { _id: r._id },
      {
        $set: set,
        ...(f.unset.length ? { $unset: Object.fromEntries(f.unset.map((k) => [k, ""])) } : {}),
        $push: { history: { at: now, by: user.name, note: `Edited: ${keys.join(", ")}` } },
      } as never
    );
    await audit({
      actor: user,
      action: "camp_patient.edited",
      entityType: "camp_patient",
      entityId: String(r._id),
      ref: `${r.communityName}`,
      summary: `Edited: ${keys.join(", ")}`,
      meta: { fields: keys },
    });
    return json({ patient: publicCampPatient((await col.findOne({ _id: r._id }))!) });
  } catch (e) {
    return handleError(e);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis");
    const r = await load((await ctx.params).id);
    await (await campPatientsCol()).deleteOne({ _id: r._id });
    await audit({
      actor: user,
      action: "camp_patient.deleted",
      entityType: "camp_patient",
      entityId: String(r._id),
      ref: `${r.communityName}`,
      summary: "Camp patient deleted",
    });
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
}
