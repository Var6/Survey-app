import { json, handleError, requireRoles } from "@/lib/api";
import { campPatientsCol, meetingRecordsCol, type MeetingRecordDoc } from "@/lib/models";
import { buildRecordFilter, kindOf } from "@/lib/meeting-records";
import { dayCell, exportResponse, fileUrls, istDateTime, linkLines, type ExportCell } from "@/lib/export";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

/** Participants per group (type of meeting / camp, community): the breakdown the screen shows. */
function breakdown(docs: MeetingRecordDoc[], key: (d: MeetingRecordDoc) => string): ExportCell[][] {
  const by = new Map<string, { n: number; people: number; noCount: number }>();
  for (const d of docs) {
    const k = key(d) || "—";
    const a = by.get(k) || { n: 0, people: 0, noCount: 0 };
    a.n++;
    if (typeof d.totalParticipants === "number") a.people += d.totalParticipants;
    else a.noCount++;
    by.set(k, a);
  }
  const rows: ExportCell[][] = [...by.entries()]
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
    .map(([k, a]) => [k, a.n, a.people, a.n - a.noCount ? Math.round(a.people / (a.n - a.noCount)) : "", a.noCount || ""]);
  const all = docs.reduce((s, d) => s + (d.totalParticipants ?? 0), 0);
  const counted = docs.filter((d) => typeof d.totalParticipants === "number").length;
  rows.push(["Total", docs.length, all, counted ? Math.round(all / counted) : "", docs.length - counted || ""]);
  return rows;
}

/** Excel (default) or CSV of the meeting reports — or camp reports (kind=camp) — matching the current filters. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const p = new URL(req.url).searchParams;
    const filter = buildRecordFilter(user, p);
    const col = await meetingRecordsCol();
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: "Too many reports for one file — narrow the dates." }, 413);
    const docs = await col.find(filter).sort({ meetingDate: -1, _id: -1 }).toArray();

    const camp = kindOf(p.get("kind")) === "camp";
    // Camp reports: how many patients are recorded against each camp.
    const patients = new Map<string, number>();
    if (camp && docs.length) {
      const counts = await (await campPatientsCol())
        .aggregate<{ _id: unknown; n: number }>([
          { $match: { campRecordId: { $in: docs.map((d) => d._id) } } },
          { $group: { _id: "$campRecordId", n: { $sum: 1 } } },
        ])
        .toArray();
      for (const c of counts) patients.set(String(c._id), c.n);
    }
    const filed = (d: MeetingRecordDoc) =>
      d.cmName ? `${d.cmName}${d.cmInferred ? " (community CM)" : ""}` : d.source === "import" ? "Imported (Google Form)" : "";
    const count = (d: MeetingRecordDoc) => (d.totalParticipants == null ? "" : d.totalParticipants);

    const head = camp
      ? ["Date of camp", "Community", "Type of camp", "Support given at the camp", "Supported by (type)", "Supporting organisation / person", "Total participants", "Participating doctors / members", "Patients recorded", "Attendance (uploaded)", "Attendance (links)", "Group photo (uploaded)", "Group photo (links)", "Remarks", "Filed by", "Source", "Filed on (IST)"]
      : ["Meeting date", "Community", "Type of meeting", "Topic discussed", "Total participants", "Attendance sheet (uploaded)", "Attendance sheet (links)", "Group photo (uploaded)", "Group photo (links)", "Remarks", "Filed by", "Source", "Filed on (IST)"];
    const rows: ExportCell[][] = docs.map((d) => {
      const evidence = [fileUrls(d.attendanceFiles), linkLines(d.attendanceLinks), fileUrls(d.photoFiles), linkLines(d.photoLinks)];
      const tail = [d.remarks || "", filed(d), d.source === "import" ? "Google Form" : "App", istDateTime(d.submittedAt)];
      return camp
        ? [dayCell(d.meetingDate), d.communityName, d.typeLabel, d.topic, d.stakeholderTypeLabel || "", d.stakeholderName || "", count(d), d.participantNotes || "", patients.get(String(d._id)) ?? 0, ...evidence, ...tail]
        : [dayCell(d.meetingDate), d.communityName, d.typeLabel, d.topic, count(d), ...evidence, ...tail];
    });
    const widths = camp
      ? [12, 22, 16, 50, 16, 28, 12, 36, 10, 40, 40, 40, 40, 40, 20, 12, 17]
      : [12, 22, 20, 60, 12, 40, 40, 40, 40, 40, 20, 12, 17];
    const sumHead = (what: string) => [what, camp ? "Camps" : "Meetings", "Participants", "Average per report", "Reports without a count"];

    const stamp = p.get("from") || p.get("to") ? `${p.get("from") || "start"}_to_${p.get("to") || "today"}` : new Date().toISOString().slice(0, 10);
    return exportResponse(
      [
        { sheet: camp ? "Camp reports" : "Meeting reports", head, rows, widths },
        { sheet: "Participants by type", head: sumHead(camp ? "Type of camp" : "Type of meeting"), rows: breakdown(docs, (d) => d.typeLabel), widths: [26, 12, 14, 16, 20] },
        { sheet: "Participants by community", head: sumHead("Community"), rows: breakdown(docs, (d) => d.communityName), widths: [28, 12, 14, 16, 20] },
        ...(camp
          ? [{ sheet: "By supporting body", head: sumHead("Supported by"), rows: breakdown(docs, (d) => d.stakeholderTypeLabel || ""), widths: [26, 12, 14, 16, 20] }]
          : []),
      ],
      { format: p.get("format"), filename: `${camp ? "camp" : "meeting"}-reports-${stamp}` }
    );
  } catch (e) {
    return handleError(e);
  }
}
