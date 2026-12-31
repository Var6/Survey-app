import { json, handleError, requireRoles } from "@/lib/api";
import { campPatientsCol, meetingRecordsCol } from "@/lib/models";
import { SEX_LABEL, buildPatientFilter } from "@/lib/camp-patients";
import { dayCell, exportResponse, istDateTime, type ExportCell } from "@/lib/export";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

/** Excel (default) or CSV of the patients matching the current filters (e.g. ?campId=…). */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildPatientFilter(user, p);
    const col = await campPatientsCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many patients for one file — narrow the filters." }, 413);
    const docs = await col.find(filter).sort({ communityName: 1, campRecordId: 1, sourceSheet: 1, serial: 1 }).toArray();

    const camps = new Map(
      (await (await meetingRecordsCol()).find({ _id: { $in: docs.map((d) => d.campRecordId).filter((x): x is NonNullable<typeof x> => !!x) } }, { projection: { meetingDate: 1, typeLabel: 1 } }).toArray()).map((c) => [String(c._id), c])
    );
    const yn = (b: boolean | undefined) => (b === undefined ? "" : b ? "Yes" : "No");
    const head = [
      "Camp date", "Type of camp", "Community", "Community as typed", "SI", "Name", "Phone", "Age", "Sex", "High risk", "Issue", "X-Ray screening (TB)", "BP",
      "Completed", "Follow-up required", "Case closed", "Note", "Source sheet", "Added on (IST)",
    ];
    const rows: ExportCell[][] = docs.map((d) => {
      const c = d.campRecordId ? camps.get(String(d.campRecordId)) : undefined;
      return [
        c?.meetingDate ? dayCell(c.meetingDate) : "Not linked to a camp", c?.typeLabel || "",
        d.communityName, d.communityAsTyped || "", d.serial, d.name, d.phone || "", d.age ?? "", d.sex ? SEX_LABEL[d.sex] : "",
        yn(d.highRisk), d.issue || "", d.xrayScreening || "", d.bp || "", yn(d.completed), yn(d.followUpRequired), yn(d.caseClosed), d.note || "",
        d.source === "app" ? "Added in the app" : d.sourceSheet, istDateTime(d.createdAt),
      ];
    });
    const first = docs[0]?.campRecordId ? camps.get(String(docs[0].campRecordId))?.meetingDate : undefined;
    const stamp = p.get("campId") ? `camp-${String(first || "patients").replace(/[^0-9A-Za-z-]+/g, "-")}` : new Date().toISOString().slice(0, 10);
    const widths = [14, 16, 24, 22, 6, 28, 16, 6, 8, 10, 26, 14, 10, 11, 14, 11, 24, 26, 17];
    return exportResponse([{ sheet: "Camp patients", head, rows, widths }], { format: p.get("format"), filename: `camp-patients-${stamp}` });
  } catch (e) {
    return handleError(e);
  }
}
