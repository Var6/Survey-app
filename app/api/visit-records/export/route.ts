import { json, handleError, requireRoles } from "@/lib/api";
import { visitRecordsCol, type VisitRecordDoc } from "@/lib/models";
import { buildVisitFilter, visitedTypeLabel } from "@/lib/visit-records";
import { dayCell, exportResponse, fileUrls, istDateTime, linkLines, type ExportCell } from "@/lib/export";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

/** Excel (default) or CSV of the visit reports matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildVisitFilter(user, p);
    const col = await visitRecordsCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many reports for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort({ visitDate: -1, _id: -1 }).toArray();

    const filed = (d: VisitRecordDoc) => d.cmName || (d.source === "import" ? "Imported (Google Form)" : "");
    const head = [
      "Date of visit", "Community", "Tola as typed", "Visited", "People met", "What was discussed",
      "School", "Principal", "Principal phone", "ASHA", "ASHA phone", "ANM", "ANM phone",
      "Health facility", "Doctor", "Doctor phone", "Photos (uploaded)", "Photos (links)", "Remarks", "Filed by", "Source", "Filed on (IST)",
    ];
    const rows: ExportCell[][] = docs.map((d) => [
      dayCell(d.visitDate), d.communityName, d.tolaAsTyped || "", visitedTypeLabel(d.visitedType), d.stakeholderNames || "", d.discussion,
      d.schoolName || "", d.principalName || "", d.principalPhone || "", d.ashaName || "", d.ashaPhone || "", d.anmName || "", d.anmPhone || "",
      d.facilityName || "", d.doctorName || "", d.doctorPhone || "", fileUrls(d.photoFiles), linkLines(d.photoLinks), d.remarks || "",
      filed(d), d.source === "import" ? "Google Form" : "App", istDateTime(d.submittedAt),
    ]);
    const widths = [12, 22, 18, 16, 26, 60, 28, 22, 16, 20, 16, 20, 16, 26, 22, 16, 40, 40, 40, 20, 12, 17];
    const stamp = p.get("from") || p.get("to") ? `${p.get("from") || "start"}_to_${p.get("to") || "today"}` : new Date().toISOString().slice(0, 10);
    return exportResponse([{ sheet: "Visit reports", head, rows, widths }], { format: p.get("format"), filename: `visit-reports-${stamp}` });
  } catch (e) {
    return handleError(e);
  }
}
