import { ObjectId } from "mongodb";
import { json, handleError, requireRoles } from "@/lib/api";
import { campsCol, usersCol } from "@/lib/models";
import { settlementLabels } from "@/lib/settlements";
import { buildCampFilter, scheduleSort } from "@/lib/schedule-filters";
import { EXPORT_ROW_LIMIT, exportFormat, fileDate, historyCell, istStamp, tableResponse } from "@/lib/export-table";

export const runtime = "nodejs";

const STATUS_LABEL: Record<string, string> = { scheduled: "Scheduled", cancelled: "Cancelled", completed: "Held" };
const ROLE_LABEL: Record<string, string> = {
  director: "Director", programme_manager: "Programme Manager", mis: "MIS", cm: "Community Mobiliser", accountant: "Accountant",
};
const CALENDAR_LABEL: Record<string, string> = {
  synced: "On Google Calendar", cancelled: "Removed from calendar", failed: "Sync failed",
  not_configured: "Calendar not connected", pending: "Pending",
};

/**
 * Excel (default) or CSV of the planned camps matching the screen's filters
 * (?when=upcoming|past, ?status=…, ?type=…, ?from/?to) — every page.
 */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildCampFilter(user, p);
    const col = await campsCol();
    const total = await col.countDocuments(filter);
    if (total > EXPORT_ROW_LIMIT) return json({ error: "Too many camps for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort(scheduleSort(p)).toArray();

    const ids = [...new Set(docs.flatMap((c) => (c.assignedCmIds || []).map(String)))].map((i) => new ObjectId(i));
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
      "Camp ID", "Date", "Start time", "End time", "Camp name", "Camp type", "Status",
      "Venue", "Community", "Community code", "Programme", "Person responsible",
      "Assigned CMs", "No. of CMs assigned", "Description", "Instructions",
      "Planned by", "Planned by (role)", "Google Calendar", "Calendar link", "Calendar error",
      "Created on", "Last updated", "History",
    ];
    const rows = docs.map((c) => [
      c.campCode, c.date, c.startTime || "", c.endTime || "", c.name, c.typeLabel, STATUS_LABEL[c.status] ?? c.status,
      c.venue, c.settlementCode ? labels[c.settlementCode] || c.settlementCode : "", c.settlementCode || "", c.programme || "", c.responsibleName || "",
      (c.assignedCmIds || []).map(cmName).join(", "), (c.assignedCmIds || []).length, c.description || "", c.instructions || "",
      c.createdByName, ROLE_LABEL[c.createdByRole] ?? c.createdByRole,
      CALENDAR_LABEL[c.calendar?.status ?? "pending"] ?? c.calendar?.status ?? "", c.calendar?.htmlLink || "", c.calendar?.lastError || "",
      istStamp(c.createdAt), istStamp(c.updatedAt), historyCell(c.history),
    ]);

    const view = p.get("status") === "cancelled" ? "cancelled" : p.get("when") || "all";
    return tableResponse({
      head,
      rows,
      widths: [11, 12, 9, 9, 30, 20, 11, 28, 22, 16, 18, 22, 32, 9, 40, 40, 20, 16, 18, 30, 30, 17, 17, 50],
      sheetName: "Planned camps",
      filename: `planned-camps-${view}-${fileDate()}`,
      format: exportFormat(p),
    });
  } catch (e) {
    return handleError(e);
  }
}
