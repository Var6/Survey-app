import { json, handleError, requireRoles } from "@/lib/api";
import { groupMembersCol } from "@/lib/models";
import { buildGroupFilter, groupLabel, mobilizersByCommunity } from "@/lib/group-members";
import { exportResponse, istDateTime } from "@/lib/export";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

/** Excel (default) or CSV of the group members matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const p = new URL(req.url).searchParams;
    const filter = await buildGroupFilter(user, p);
    const col = await groupMembersCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many members for one file — narrow the filters." }, 413);
    const docs = await col.find(filter).sort({ communityName: 1, group: 1, serial: 1, name: 1, _id: 1 }).toArray();
    const mob = await mobilizersByCommunity();

    const head = ["Group", "Community", "Tola as typed", "SI (row on sheet)", "Name", "Mobile number", "Age", "Parent's name", "Mobilizer", "Remarks", "Source", "Added on (IST)"];
    const rows = docs.map((d) => [
      groupLabel(d.group), d.communityName, d.tolaAsTyped || "", d.serial ?? "", d.name, d.phone || "", d.age ?? "",
      d.parentName || "", (mob[d.settlementCode] ?? []).map((m) => m.name).join(", ") || "Not assigned", d.remarks || "",
      d.source === "import" ? "Group Data workbook" : "App", istDateTime(d.createdAt),
    ]);
    const byGroup = new Map<string, number>();
    for (const d of docs) {
      const k = `${d.communityName}\u0000${groupLabel(d.group)}`;
      byGroup.set(k, (byGroup.get(k) ?? 0) + 1);
    }
    // Phones are written as text, so leading zeros and "+91" survive.
    return exportResponse(
      [
        { sheet: "Group details", head, rows, widths: [18, 26, 22, 8, 26, 18, 8, 24, 24, 30, 18, 17] },
        {
          sheet: "Members by group",
          head: ["Community", "Group", "Members"],
          rows: [...byGroup.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => [...k.split("\u0000"), n]),
          widths: [28, 18, 10],
        },
      ],
      { format: p.get("format"), filename: `group-details-${new Date().toISOString().slice(0, 10)}` }
    );
  } catch (e) {
    return handleError(e);
  }
}
