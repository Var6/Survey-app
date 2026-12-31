import { json, handleError, requireRoles } from "@/lib/api";
import { lifeSkillReportsCol } from "@/lib/models";
import { dayCell, exportResponse, fileUrls, istDateTime, linkLines, type ExportCell } from "@/lib/export";
import { buildLifeSkillFilter } from "@/lib/life-skill";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

/** Excel (default) or CSV of the life skill reports matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildLifeSkillFilter(user, p);
    const col = await lifeSkillReportsCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many reports for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort({ reportDate: -1, _id: -1 }).toArray();

    const head = [
      "Date", "Community", "Mobiliser", "Trainer / facilitator", "Participants", "Objectives and topics covered",
      "Challenges faced", "Attendance sheet (uploaded)", "Attendance sheet (links)", "Group photo (uploaded)", "Group photo (links)", "Filed on (IST)",
    ];
    const rows: ExportCell[][] = docs.map((d) => [
      dayCell(d.reportDate), d.communityName, d.cmName, d.trainerName, d.participants ?? "", d.objectives,
      d.challenges || "", fileUrls(d.attendanceFiles), linkLines(d.attendanceLinks), fileUrls(d.photoFiles), linkLines(d.photoLinks), istDateTime(d.submittedAt),
    ]);
    const widths = [12, 22, 22, 24, 12, 60, 40, 44, 44, 44, 44, 17];
    const stamp = p.get("from") || p.get("to") ? `${p.get("from") || "start"}_to_${p.get("to") || "today"}` : new Date().toISOString().slice(0, 10);
    return exportResponse([{ sheet: "Life skill reports", head, rows, widths }], { format: p.get("format"), filename: `life-skill-reports-${stamp}` });
  } catch (e) {
    return handleError(e);
  }
}
