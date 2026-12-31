import { ObjectId } from "mongodb";
import { json, handleError, requireRoles } from "@/lib/api";
import { usersCol, weeklyReportsCol } from "@/lib/models";
import { buildWeeklyWorkbook } from "@/lib/export";
import { settlementLabels } from "@/lib/settlements";

export const runtime = "nodejs";
const MAX_ROWS = 5000;

const STATUSES = ["draft", "submitted", "approved", "returned"];

export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const params = new URL(req.url).searchParams;

    // Same rule as the on-screen list (app/api/weekly/route.ts): a Programme
    // Manager gets their own reports, and the status shown on screen applies.
    const filter: Record<string, unknown> = {};
    if (user.role === "programme_manager") filter.programmeManagerId = user._id;
    const status = params.get("status");
    if (status && STATUSES.includes(status)) filter.status = status;

    const col = await weeklyReportsCol();
    // Every matching report, or a clear message — never a silently cut file.
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: `${total} reports match — too many for one file.` }, 413);
    const docs = await col.find(filter).sort({ weekStart: -1, _id: -1 }).toArray();
    // Author (current name, as the list shows it) and reviewer names only.
    const ids = [...new Set(docs.flatMap((d) => [d.programmeManagerId, d.reviewedBy]).filter(Boolean).map(String))];
    const users = ids.length
      ? await (await usersCol()).find({ _id: { $in: ids.map((i) => new ObjectId(i)) } }, { projection: { name: 1 } }).toArray()
      : [];
    const userNames = Object.fromEntries(users.map((u) => [String(u._id), u.name]));
    const buf = await buildWeeklyWorkbook(
      docs.map((d) => ({ ...d, pmName: userNames[String(d.programmeManagerId)] ?? d.pmName })),
      { userNames, labels: await settlementLabels() }
    );
    const date = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="janman-weekly-reports-${date}.xlsx"`,
        "Cache-Control": "no-store",
        "X-Total-Rows": String(docs.length),
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
