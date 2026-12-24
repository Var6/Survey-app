import { ObjectId, type Filter } from "mongodb";
import { HttpError } from "./api";
import { usersCol, type GroupKey, type GroupMemberDoc, type UserDoc } from "./models";
import { clip } from "./schedule";

export const GROUPS: { key: GroupKey; label: string; hi: string }[] = [
  { key: "women", label: "Women's group", hi: "महिला समूह" },
  { key: "youth_boys", label: "Youth boys' group", hi: "युवा लड़के समूह" },
  { key: "youth_girls", label: "Youth girls' group", hi: "युवा लड़कियाँ समूह" },
  { key: "children", label: "Children's group", hi: "बच्चों का समूह" },
];
export const groupLabel = (k: string) => GROUPS.find((g) => g.key === k)?.label ?? k;

export function parseGroup(v: unknown): GroupKey {
  const g = GROUPS.find((x) => x.key === v);
  if (!g) throw new HttpError(400, "Choose the group: Women's, Youth boys', Youth girls' or Children's");
  return g.key;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const normName = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
export const phoneDigits = (s: string) => s.replace(/\D/g, "");

/** The fields a member form sends, cleaned. `children` decides whether age / parent are kept. */
export function cleanMember(body: Record<string, unknown>, group: GroupKey) {
  const name = clip(body.name, 120);
  if (name.length < 2) throw new HttpError(400, "Write the name");
  const out: { name: string; phone?: string; age?: number; parentName?: string; remarks?: string } = { name };
  const phone = clip(body.phone, 40);
  if (phone) out.phone = phone;
  if (group === "children") {
    const raw = clip(body.age, 3);
    if (raw) {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 25) throw new HttpError(400, "Age must be a whole number between 0 and 25");
      out.age = n;
    }
    const parent = clip(body.parentName, 120);
    if (parent) out.parentName = parent;
  }
  const remarks = clip(body.remarks, 1000);
  if (remarks) out.remarks = remarks;
  return out;
}

/** CMs of each community, read live (nothing is stored on the member). */
export async function mobilizersByCommunity(): Promise<Record<string, { id: string; name: string }[]>> {
  const cms = await (await usersCol())
    .find({ role: "cm", active: { $ne: false } }, { projection: { name: 1, communities: 1 } })
    .sort({ name: 1 })
    .toArray();
  const out: Record<string, { id: string; name: string }[]> = {};
  for (const u of cms) for (const code of u.communities ?? []) (out[code] ||= []).push({ id: String(u._id), name: u.name });
  return out;
}

/** Communities a user may see: null = all. A CM sees only the communities assigned to them. */
export function allowedCommunities(user: Pick<UserDoc, "role" | "communities">): string[] | null {
  return user.role === "cm" ? user.communities ?? [] : null;
}

/** One filter for the list, the summary and the exports. `skip` leaves one filter out (for the status matrix). */
export async function buildGroupFilter(
  user: Pick<UserDoc, "role" | "communities">,
  p: URLSearchParams,
  skip: { group?: boolean; community?: boolean } = {}
): Promise<Filter<GroupMemberDoc>> {
  const and: Filter<GroupMemberDoc>[] = [];
  const allowed = allowedCommunities(user);
  if (allowed) and.push({ settlementCode: { $in: allowed } });
  const group = p.get("group");
  if (group && !skip.group) and.push({ group: group as GroupKey });
  const community = p.get("community");
  if (community && !skip.community) and.push({ settlementCode: community });
  const mobilizer = p.get("mobilizer");
  if (mobilizer && user.role !== "cm") {
    let codes: string[] = [];
    try {
      const u = await (await usersCol()).findOne({ _id: new ObjectId(mobilizer), role: "cm" }, { projection: { communities: 1 } });
      codes = u?.communities ?? [];
    } catch {
      /* malformed id → matches nothing */
    }
    and.push({ settlementCode: { $in: codes } });
  }
  const q = (p.get("q") || "").trim();
  if (q) {
    const re = { $regex: escapeRe(q), $options: "i" };
    and.push({ $or: [{ name: re }, { phone: re }, { parentName: re }, { tolaAsTyped: re }] });
  }
  return and.length ? { $and: and } : {};
}

export function publicGroupMember(r: GroupMemberDoc, mob: Record<string, { id: string; name: string }[]>) {
  return {
    id: String(r._id),
    group: r.group,
    settlementCode: r.settlementCode,
    communityName: r.communityName,
    tolaAsTyped: r.tolaAsTyped ?? null,
    name: r.name,
    phone: r.phone ?? null,
    age: r.age ?? null,
    parentName: r.parentName ?? null,
    serial: r.serial ?? null,
    remarks: r.remarks ?? null,
    mobilizerNames: (mob[r.settlementCode] ?? []).map((m) => m.name),
    source: r.source,
    history: r.history ?? [],
    updatedAt: r.updatedAt,
  };
}
