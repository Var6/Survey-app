import { ObjectId } from "mongodb";
import { json, handleError, requireRoles } from "@/lib/api";
import { meetingsCol, usersCol } from "@/lib/models";
import { settlementLabels } from "@/lib/settlements";
import { buildMeetingFilter, scheduleSort } from "@/lib/schedule-filters";
import { EXPORT_ROW_LIMIT, exportFormat, fileDate, historyCell, istStamp, tableResponse } from "@/lib/export-table";

export const runtime = "nodejs";

const STATUS_LABEL: Record<string, string> = { scheduled: "Scheduled", cancelled: "Cancelled", completed: "Held" };

/**
 * Excel (default) or CSV of the planned community meetings matching the
 * screen's filters (?when=upcoming|past, ?status=…, ?from/?to) — every page.
 */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildMeetingFilter(user, p);
    const col = await meetingsCol();
    const total = await col.countDocuments(filter);
    if (total > EXPORT_ROW_LIMIT) return json({ error: "Too many meetings for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort(scheduleSort(p)).toArray();

    const ids = [...new Set(docs.flatMap((m) => [String(m.organiserCmId), ...(m.taggedCmIds || []).map(String)]))].map((i) => new ObjectId(i));
    const people = ids.length
      ? await (await usersCol()).find({ _id: { $in: ids } }, { projection: { name: 1, mobiliserCode: 1 } }).toArray()
      : [];
    const byId = new Map(people.map((u) => [String(u._id), u]));
    const labels = await settlementLabels();
    const cmName = (id: ObjectId) => {
      const u = byId.get(String(id));
      return u ? `${u.name}${u.mobiliserCode ? ` (${u.mobiliserCode})` : ""}` : "CM";
    };

    const head = [
      "Meeting ID", "Date", "Start time", "End time", "Title", "Meeting type", "Status",
      "Location", "Community", "Community code", "Expected participants",
      "Agenda", "Description", "Other information",
      "Organised by (CM)", "Organiser code", "Tagged CMs", "No. of CMs tagged",
      "Created on", "Last updated", "History",
    ];
    const rows = docs.map((m) => [
      m.meetingCode, m.date, m.startTime || "", m.endTime || "", m.title, m.typeLabel, STATUS_LABEL[m.status] ?? m.status,
      m.location, m.settlementCode ? labels[m.settlementCode] || m.settlementCode : "", m.settlementCode || "", m.expectedParticipants ?? "",
      m.agenda || "", m.description || "", m.notes || "",
      byId.get(String(m.organiserCmId))?.name || m.organiserName, byId.get(String(m.organiserCmId))?.mobiliserCode || "",
      (m.taggedCmIds || []).map(cmName).join(", "), (m.taggedCmIds || []).length,
      istStamp(m.createdAt), istStamp(m.updatedAt), historyCell(m.history),
    ]);

    const view = p.get("status") === "cancelled" ? "cancelled" : p.get("when") || "all";
    return tableResponse({
      head,
      rows,
      widths: [11, 12, 9, 9, 30, 20, 11, 28, 22, 16, 10, 40, 40, 30, 22, 10, 32, 9, 17, 17, 50],
      sheetName: "Planned meetings",
      filename: `planned-meetings-${view}-${fileDate()}`,
      format: exportFormat(p),
    });
  } catch (e) {
    return handleError(e);
  }
}
