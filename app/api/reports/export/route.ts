import { ObjectId } from "mongodb";
import { json, handleError, requireRoles } from "@/lib/api";
import { reportsCol, usersCol } from "@/lib/models";
import { buildDailyReportsWorkbook } from "@/lib/export";
import { buildDailyFilter } from "@/lib/reports/query";
import { settlementLabels } from "@/lib/settlements";

export const runtime = "nodejs";
const MAX_ROWS = 20000;

export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const params = new URL(req.url).searchParams;
    const role = params.get("role") === "pm" ? "pm" : "cm";
    params.set("role", role);

    // The same filter as the daily screen (CM, dates, community), so the
    // download is exactly the set on screen.
    const filter = buildDailyFilter(user, params);

    const reports = await reportsCol();
    // Every matching report, or a clear message — never a silently cut file.
    const total = await reports.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: `${total} reports match — too many for one file. Narrow the dates.` }, 413);
    const docs = await reports.find(filter).sort({ periodDate: -1, _id: -1 }).toArray();

    const ids = [...new Set(docs.map((d) => String(d.mobiliserId)))];
    const users = await usersCol();
    const uDocs = ids.length
      ? await users.find({ _id: { $in: ids.map((i) => new ObjectId(i)) } }, { projection: { name: 1 } }).toArray()
      : [];
    const nameById = new Map(uDocs.map((u) => [String(u._id), u.name]));

    const buf = await buildDailyReportsWorkbook(
      docs.map((report) => ({ report, authorName: nameById.get(String(report.mobiliserId)) })),
      await settlementLabels()
    );
    const date = new Date().toISOString().slice(0, 10);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(params.get("from") || "") ? `-from-${params.get("from")}` : "";
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="janman-daily-${role}${from}-${date}.xlsx"`,
        "Cache-Control": "no-store",
        "X-Total-Rows": String(docs.length),
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
