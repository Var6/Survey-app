import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { lifeSkillReportsCol } from "@/lib/models";
import { publicLifeSkillReport } from "@/lib/serialize";
import { getSettlement } from "@/lib/settlements";
import { audit } from "@/lib/audit";
import { clip, oidOr400 } from "@/lib/schedule";
import { istToday } from "@/lib/time";
import { parseLinks, parseParticipants } from "@/lib/meeting-records";
import { checkReportDate, parseFiles, resolveMobiliser } from "@/lib/report-files";
import { cleanObjectives, cleanTrainer } from "@/lib/life-skill";

export const runtime = "nodejs";

async function load(id: string) {
  const r = await (await lifeSkillReportsCol()).findOne({ _id: oidOr400(id, "record id") });
  if (!r) throw new HttpError(404, "Life skill report not found");
  return r;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const r = await load((await ctx.params).id);
    if (user.role === "cm" && String(r.cmId) !== String(user._id)) {
      throw new HttpError(404, "Life skill report not found");
    }
    return json({ record: publicLifeSkillReport(r) });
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
    if (body.reportDate !== undefined) {
      set.reportDate = checkReportDate(body.reportDate, istToday(), "training");
      changed.push("reportDate");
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
    if (body.trainerName !== undefined) {
      set.trainerName = cleanTrainer(body.trainerName);
      changed.push("trainerName");
    }
    if (body.participants !== undefined) {
      set.participants = parseParticipants(body.participants);
      changed.push("participants");
    }
    if (body.objectives !== undefined) {
      set.objectives = cleanObjectives(body.objectives);
      changed.push("objectives");
    }
    if (body.challenges !== undefined) {
      const v = clip(body.challenges, 4000);
      if (v) set.challenges = v;
      else unset.challenges = "";
      changed.push("challenges");
    }
    if (body.attendanceFiles !== undefined) {
      set.attendanceFiles = parseFiles(body.attendanceFiles, "Attendance sheet");
      changed.push("attendanceFiles");
    }
    if (body.attendanceLinks !== undefined) {
      set.attendanceLinks = parseLinks(body.attendanceLinks, "Attendance sheet");
      changed.push("attendanceLinks");
    }
    if (body.photoFiles !== undefined) {
      set.photoFiles = parseFiles(body.photoFiles, "Group photo");
      changed.push("photoFiles");
    }
    if (body.photoLinks !== undefined) {
      set.photoLinks = parseLinks(body.photoLinks, "Group photo");
      changed.push("photoLinks");
    }
    if (!changed.length) throw new HttpError(400, "Nothing to change");

    const now = new Date();
    set.updatedAt = now;
    const col = await lifeSkillReportsCol();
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
      action: "life_skill_report.edited",
      entityType: "life_skill_report",
      entityId: String(r._id),
      ref: `${r.communityName} ${r.reportDate}`,
      summary: `Edited: ${changed.join(", ")}`,
    });
    return json({ record: publicLifeSkillReport((await col.findOne({ _id: r._id }))!) });
  } catch (e) {
    return handleError(e);
  }
}

/** Director and MIS — for duplicates and test entries. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis");
    const r = await load((await ctx.params).id);
    await (await lifeSkillReportsCol()).deleteOne({ _id: r._id });
    await audit({
      actor: user,
      action: "life_skill_report.deleted",
      entityType: "life_skill_report",
      entityId: String(r._id),
      ref: `${r.communityName} ${r.reportDate}`,
      summary: "Report deleted",
    });
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
}
