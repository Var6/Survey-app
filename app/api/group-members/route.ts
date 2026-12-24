import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { groupMembersCol, ensureIndexes, type GroupMemberDoc } from "@/lib/models";
import { getSettlement, listSettlements } from "@/lib/settlements";
import { audit } from "@/lib/audit";
import { clip } from "@/lib/schedule";
import {
  GROUPS,
  allowedCommunities,
  buildGroupFilter,
  cleanMember,
  mobilizersByCommunity,
  normName,
  parseGroup,
  phoneDigits,
  publicGroupMember,
} from "@/lib/group-members";

export const runtime = "nodejs";

/**
 * Community group details. Office roles see every community; a CM sees only the
 * communities assigned to them. The mobilizer of a row is read from the CMs
 * assigned to its community at the time of the request — it is not stored.
 *
 * `status` is the "Group Status" matrix: which groups exist in each community,
 * derived from the members (a group exists where it has at least one member).
 * It ignores the group / community / search filters so the strip stays whole.
 */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const p = new URL(req.url).searchParams;
    const filter = await buildGroupFilter(user, p);
    const page = Math.max(Number(p.get("page")) || 1, 1);
    const pageSize = Math.min(Math.max(Number(p.get("pageSize")) || 100, 1), 200);

    const col = await groupMembersCol();
    const mobFilter = await buildGroupFilter(user, p, { group: true, community: true });
    const [docs, total, byGroup, byCommunity, matrix, settlements, mob] = await Promise.all([
      col
        .find(filter)
        .sort({ communityName: 1, group: 1, serial: 1, name: 1, _id: 1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      col.countDocuments(filter),
      // Summary of the WHOLE filtered set, not just this page.
      col.aggregate<{ _id: string; n: number }>([{ $match: filter }, { $group: { _id: "$group", n: { $sum: 1 } } }]).toArray(),
      col
        .aggregate<{ _id: { code: string; name: string }; n: number }>([
          { $match: filter },
          { $group: { _id: { code: "$settlementCode", name: "$communityName" }, n: { $sum: 1 } } },
          { $sort: { "_id.name": 1 } },
        ])
        .toArray(),
      // The matrix follows the mobilizer filter / CM scope only.
      col
        .aggregate<{ _id: { code: string; group: string }; n: number }>([
          { $match: mobFilter },
          { $group: { _id: { code: "$settlementCode", group: "$group" }, n: { $sum: 1 } } },
        ])
        .toArray(),
      listSettlements(),
      mobilizersByCommunity(),
    ]);

    const allowed = allowedCommunities(user);
    const counts: Record<string, Record<string, number>> = {};
    for (const m of matrix) (counts[m._id.code] ||= {})[m._id.group] = m.n;
    const mobCode = p.get("mobilizer");
    const statusRows = settlements
      .filter((s) => (allowed ? allowed.includes(s.code) : true))
      .map((s) => ({
        code: s.code,
        label: s.label,
        counts: Object.fromEntries(GROUPS.map((g) => [g.key, counts[s.code]?.[g.key] ?? 0])),
        exists: Object.fromEntries(GROUPS.map((g) => [g.key, (counts[s.code]?.[g.key] ?? 0) > 0])),
        mobilizerNames: (mob[s.code] ?? []).map((m) => m.name),
      }))
      // With a mobilizer chosen, show only their communities (rows with nothing to show are dropped).
      .filter((r) => !mobCode || Object.values(r.counts).some((n) => (n as number) > 0));

    return json({
      members: docs.map((d) => publicGroupMember(d, mob)),
      total,
      page,
      pageSize,
      pages: Math.max(Math.ceil(total / pageSize), 1),
      summary: {
        total,
        byGroup: GROUPS.map((g) => ({ key: g.key, label: g.label, members: byGroup.find((b) => b._id === g.key)?.n ?? 0 })),
        byCommunity: byCommunity.map((c) => ({ code: c._id.code, label: c._id.name, members: c.n })),
      },
      status: statusRows,
    });
  } catch (e) {
    return handleError(e);
  }
}

/** MIS and Director add a member. */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("director", "mis");
    await ensureIndexes();
    const body = await readJson<Record<string, unknown>>(req);
    const group = parseGroup(body.group);
    const code = clip(body.settlementCode, 60);
    const settlement = code ? await getSettlement(code) : null;
    if (!settlement) throw new HttpError(400, "Choose the tola / community");
    const m = cleanMember(body, group);

    // The same person is not added twice to the same group of a community.
    const col = await groupMembersCol();
    const same = await col
      .find({ group, settlementCode: settlement.code }, { projection: { name: 1, phone: 1 } })
      .toArray();
    if (same.some((s) => normName(s.name) === normName(m.name) && phoneDigits(s.phone ?? "") === phoneDigits(m.phone ?? ""))) {
      throw new HttpError(409, "This person is already in that group for this community");
    }

    const now = new Date();
    const doc: GroupMemberDoc = {
      group,
      settlementCode: settlement.code,
      communityName: settlement.label,
      ...m,
      source: "app",
      history: [{ at: now, by: user.name, note: `Added by ${user.name}` }],
      createdAt: now,
      updatedAt: now,
    };
    const res = await col.insertOne(doc);
    await audit({
      actor: user,
      action: "group_member.created",
      entityType: "group_member",
      entityId: String(res.insertedId),
      ref: `${settlement.label} · ${group}`,
      summary: "Group member added",
    });
    return json({ member: publicGroupMember({ ...doc, _id: res.insertedId }, await mobilizersByCommunity()) }, 201);
  } catch (e) {
    return handleError(e);
  }
}
