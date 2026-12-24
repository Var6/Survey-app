import { ObjectId } from "mongodb";
import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { groupMembersCol } from "@/lib/models";
import { getSettlement } from "@/lib/settlements";
import { audit } from "@/lib/audit";
import { clip } from "@/lib/schedule";
import { parseGroup } from "@/lib/group-members";

export const runtime = "nodejs";
const MAX_IDS = 500;

/**
 * Bulk actions for MIS / Director on selected members:
 *   { action: "move", ids, group?, settlementCode? }   move to another group and/or community
 *   { action: "delete", ids }
 */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("director", "mis");
    const body = await readJson<Record<string, unknown>>(req);
    const raw = Array.isArray(body.ids) ? body.ids : [];
    if (!raw.length) throw new HttpError(400, "Select at least one member");
    if (raw.length > MAX_IDS) throw new HttpError(400, `Select at most ${MAX_IDS} members at a time`);
    let ids: ObjectId[];
    try {
      ids = [...new Set(raw.map(String))].map((x) => new ObjectId(x));
    } catch {
      throw new HttpError(400, "Invalid selection");
    }
    const col = await groupMembersCol();
    const now = new Date();

    if (body.action === "delete") {
      const res = await col.deleteMany({ _id: { $in: ids } });
      await audit({
        actor: user,
        action: "group_member.bulk_deleted",
        entityType: "group_member",
        entityId: "bulk",
        summary: `${res.deletedCount} group members deleted`,
        meta: { count: res.deletedCount },
      });
      return json({ ok: true, deleted: res.deletedCount });
    }

    if (body.action === "move") {
      const set: Record<string, unknown> = {};
      const changed: string[] = [];
      let group;
      if (body.group) {
        group = parseGroup(body.group);
        set.group = group;
        changed.push("group");
      }
      if (body.settlementCode) {
        const s = await getSettlement(clip(body.settlementCode, 60));
        if (!s) throw new HttpError(400, "Choose the tola / community");
        set.settlementCode = s.code;
        set.communityName = s.label;
        changed.push("community");
      }
      if (!changed.length) throw new HttpError(400, "Choose a group or a community to move to");
      set.updatedAt = now;
      const res = await col.updateMany(
        { _id: { $in: ids } },
        {
          $set: set,
          // Age and parent belong to the Children's group only.
          ...(group && group !== "children" ? { $unset: { age: "", parentName: "" } } : {}),
          $push: { history: { at: now, by: user.name, note: `Edited: ${changed.join(", ")} (bulk move)` } },
        } as never
      );
      await audit({
        actor: user,
        action: "group_member.bulk_moved",
        entityType: "group_member",
        entityId: "bulk",
        summary: `${res.modifiedCount} group members edited: ${changed.join(", ")}`,
        meta: { count: res.modifiedCount, fields: changed },
      });
      return json({ ok: true, moved: res.modifiedCount });
    }
    throw new HttpError(400, "Unknown action");
  } catch (e) {
    return handleError(e);
  }
}
