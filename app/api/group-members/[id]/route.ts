import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { groupMembersCol } from "@/lib/models";
import { getSettlement } from "@/lib/settlements";
import { audit } from "@/lib/audit";
import { clip, oidOr400 } from "@/lib/schedule";
import {
  allowedCommunities,
  cleanMember,
  mobilizersByCommunity,
  normName,
  parseGroup,
  phoneDigits,
  publicGroupMember,
} from "@/lib/group-members";

export const runtime = "nodejs";

async function load(id: string) {
  const r = await (await groupMembersCol()).findOne({ _id: oidOr400(id, "member id") });
  if (!r) throw new HttpError(404, "Group member not found");
  return r;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const r = await load((await ctx.params).id);
    const allowed = allowedCommunities(user);
    if (allowed && !allowed.includes(r.settlementCode)) throw new HttpError(404, "Group member not found");
    return json({ member: publicGroupMember(r, await mobilizersByCommunity()) });
  } catch (e) {
    return handleError(e);
  }
}

/** MIS, Director and Programme Manager correct any field. Each change is written to the member's history. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const r = await load((await ctx.params).id);
    const body = await readJson<Record<string, unknown>>(req);

    const group = body.group !== undefined ? parseGroup(body.group) : r.group;
    let code = r.settlementCode;
    let label = r.communityName;
    const changed: string[] = [];
    if (body.settlementCode !== undefined) {
      const s = await getSettlement(clip(body.settlementCode, 60));
      if (!s) throw new HttpError(400, "Choose the tola / community");
      if (s.code !== r.settlementCode) changed.push("community");
      code = s.code;
      label = s.label;
    }
    if (group !== r.group) changed.push("group");

    const merged = cleanMember({ ...r, ...body }, group);
    const set: Record<string, unknown> = { group, settlementCode: code, communityName: label };
    const unset: Record<string, ""> = {};
    const fields: [keyof typeof merged, string][] = [
      ["name", "name"], ["phone", "phone"], ["age", "age"], ["parentName", "parent"], ["remarks", "remarks"],
    ];
    for (const [k] of fields) {
      if (merged[k] !== undefined) set[k] = merged[k];
      else if (r[k] !== undefined) unset[k] = "";
    }
    for (const [k, word] of fields) {
      if (body[k] !== undefined && merged[k] !== r[k]) changed.push(word);
    }
    // Age and parent belong to the Children's group only.
    if (group !== "children") for (const k of ["age", "parentName"] as const) if (r[k] !== undefined) unset[k] = "";
    if (!changed.length) throw new HttpError(400, "Nothing to change");

    if (group !== r.group || code !== r.settlementCode || normName(merged.name) !== normName(r.name)) {
      const clash = await (await groupMembersCol())
        .find({ group, settlementCode: code, _id: { $ne: r._id } }, { projection: { name: 1, phone: 1 } })
        .toArray();
      if (clash.some((s) => normName(s.name) === normName(merged.name) && phoneDigits(s.phone ?? "") === phoneDigits(merged.phone ?? ""))) {
        throw new HttpError(409, "This person is already in that group for this community");
      }
    }

    const now = new Date();
    set.updatedAt = now;
    const col = await groupMembersCol();
    await col.updateOne(
      { _id: r._id },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $push: { history: { at: now, by: user.name, note: `Edited: ${changed.join(", ")}` } },
      } as never
    );
    // Field keys only — no names or numbers in the audit trail.
    await audit({
      actor: user,
      action: "group_member.edited",
      entityType: "group_member",
      entityId: String(r._id),
      ref: `${label} · ${group}`,
      summary: `Edited: ${changed.join(", ")}`,
    });
    return json({ member: publicGroupMember((await col.findOne({ _id: r._id }))!, await mobilizersByCommunity()) });
  } catch (e) {
    return handleError(e);
  }
}

/** Director and MIS. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis");
    const r = await load((await ctx.params).id);
    await (await groupMembersCol()).deleteOne({ _id: r._id });
    await audit({
      actor: user,
      action: "group_member.deleted",
      entityType: "group_member",
      entityId: String(r._id),
      ref: `${r.communityName} · ${r.group}`,
      summary: "Group member deleted",
    });
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
}
