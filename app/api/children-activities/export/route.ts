import { json, handleError, requireRoles } from "@/lib/api";
import { childrenActivitiesCol } from "@/lib/models";
import { dayCell, exportResponse, fileUrls, istDateTime, linkLines, type ExportCell } from "@/lib/export";
import { buildActivityFilter } from "@/lib/children-activities";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

/** Excel (default) or CSV of the children's activities matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildActivityFilter(user, p);
    const col = await childrenActivitiesCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many records for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort({ activityDate: -1, _id: -1 }).toArray();

    // Child's name / age / parent are no longer asked (Dec 2026): their columns
    // appear only when a record in the file still carries them.
    const legacy = {
      childName: docs.some((d) => d.childName),
      childAge: docs.some((d) => d.childAge != null),
      parentName: docs.some((d) => d.parentName),
    };
    const head = [
      "Date of activity", "Community", "Mobiliser",
      ...(legacy.childName ? ["Child's name"] : []), ...(legacy.childAge ? ["Child's age"] : []), ...(legacy.parentName ? ["Parent's name"] : []),
      "Phone", "Group photo (uploaded)", "Group photo (links)", "Attendance sheet (uploaded)", "Attendance sheet (links)", "Remarks", "Filed on (IST)",
    ];
    const rows: ExportCell[][] = docs.map((d) => [
      dayCell(d.activityDate), d.communityName, d.cmName,
      ...(legacy.childName ? [d.childName || ""] : []), ...(legacy.childAge ? [d.childAge ?? ""] : []), ...(legacy.parentName ? [d.parentName || ""] : []),
      d.phone || "", fileUrls(d.photoFiles), linkLines(d.photoLinks), fileUrls(d.attendanceFiles), linkLines(d.attendanceLinks), d.remarks || "", istDateTime(d.submittedAt),
    ]);
    const widths = [14, 22, 22, ...(legacy.childName ? [22] : []), ...(legacy.childAge ? [10] : []), ...(legacy.parentName ? [22] : []), 16, 44, 44, 44, 44, 40, 17];
    const stamp = p.get("from") || p.get("to") ? `${p.get("from") || "start"}_to_${p.get("to") || "today"}` : new Date().toISOString().slice(0, 10);
    return exportResponse([{ sheet: "Children's activities", head, rows, widths }], { format: p.get("format"), filename: `children-activities-${stamp}` });
  } catch (e) {
    return handleError(e);
  }
}
