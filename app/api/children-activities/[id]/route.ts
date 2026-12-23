import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { childrenActivitiesCol } from "@/lib/models";
import { publicChildrenActivity } from "@/lib/serialize";
import { getSettlement } from "@/lib/settlements";
import { audit } from "@/lib/audit";
import { clip, oidOr400 } from "@/lib/schedule";
import { istToday } from "@/lib/time";
import { parseLinks } from "@/lib/meeting-records";
import { checkReportDate, parseFiles, resolveMobiliser } from "@/lib/report-files";
import { cleanParentName, cleanPhone, parseChildAge } from "@/lib/children-activities";

export const runtime = "nodejs";

async function load(id: string) {
  const r = await (await childrenActivitiesCol()).findOne({ _id: oidOr400(id, "record id") });
  if (!r) throw new HttpError(404, "Children's activity not found");
  return r;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const r = await load((await ctx.params).id);
    if (user.role === "cm" && String(r.cmId) !== String(user._id)) {
      throw new HttpError(404, "Children's activity not found");
    }
    return json({ record: publicChildrenActivity(r) });
  } catch (e) {
    return handleError(e);
  }
}

/** MIS, Programme Manager and Director correct any field. Every change is written to the record's history. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const r = await load((await ctx.params).id);
    const body = await readJson<Record<string, unknown>>(req);

    const set: Record<string, unknown> = {};
    const unset: Record<string, ""> = {};
    const changed: string[] = [];
    if (body.activityDate !== undefined) {
      set.activityDate = checkReportDate(body.activityDate, istToday(), "activity");
      changed.push("activityDate");
    }
    if (body.settlementCode !== undefined) {
      const s = await getSettlement(clip(body.settlementCode, 60));
      if (!s) throw new HttpError(400, "Choose the tola / community");
      set.settlementCode = s.code;
      set.communityName = s.label;
      changed.push("settlementCode");
    }
    if (body.cmId !== undefined) {
      const m = await resolveMobiliser(user, body.cmId);
      set.cmId = m.cmId;
      set.cmName = m.cmName;
      changed.push("cmId");
    }
    if (body.childName !== undefined) {
      const v = clip(body.childName, 200);
      if (v) set.childName = v;
      else unset.childName = "";
      changed.push("childName");
    }
    if (body.childAge !== undefined) {
      set.childAge = parseChildAge(body.childAge);
      changed.push("childAge");
    }
    if (body.parentName !== undefined) {
      set.parentName = cleanParentName(body.parentName);
      changed.push("parentName");
    }
    if (body.phone !== undefined) {
      const v = cleanPhone(body.phone);
      if (v) set.phone = v;
      else unset.phone = "";
      changed.push("phone");
    }
    if (body.photoFiles !== undefined) {
      set.photoFiles = parseFiles(body.photoFiles, "Group photo");
      changed.push("photoFiles");
    }
    if (body.photoLinks !== undefined) {
      set.photoLinks = parseLinks(body.photoLinks, "Group photo");
      changed.push("photoLinks");
    }
    if (body.attendanceFiles !== undefined) {
      set.attendanceFiles = parseFiles(body.attendanceFiles, "Attendance sheet");
      changed.push("attendanceFiles");
    }
    if (body.attendanceLinks !== undefined) {
      set.attendanceLinks = parseLinks(body.attendanceLinks, "Attendance sheet");
      changed.push("attendanceLinks");
    }
    if (body.remarks !== undefined) {
      const v = clip(body.remarks, 4000);
      if (v) set.remarks = v;
      else unset.remarks = "";
      changed.push("remarks");
    }
    if (!changed.length) throw new HttpError(400, "Nothing to change");

    const now = new Date();
    set.updatedAt = now;
    const col = await childrenActivitiesCol();
    await col.updateOne(
      { _id: r._id },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $push: { history: { at: now, by: user.name, note: `Edited: ${changed.join(", ")}` } },
      } as never
    );
    await audit({
      actor: user,
      action: "children_activity.edited",
      entityType: "children_activity",
      entityId: String(r._id),
      ref: `${r.communityName} ${r.activityDate}`,
      summary: `Edited: ${changed.join(", ")}`,
    });
    return json({ record: publicChildrenActivity((await col.findOne({ _id: r._id }))!) });
  } catch (e) {
    return handleError(e);
  }
}

/** Director and MIS — for duplicates and test entries. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis");
    const r = await load((await ctx.params).id);
    await (await childrenActivitiesCol()).deleteOne({ _id: r._id });
    await audit({
      actor: user,
      action: "children_activity.deleted",
      entityType: "children_activity",
      entityId: String(r._id),
      ref: `${r.communityName} ${r.activityDate}`,
      summary: "Activity deleted",
    });
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
}
