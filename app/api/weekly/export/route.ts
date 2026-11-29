import { handleError, requireRoles } from "@/lib/api";
import { weeklyReportsCol } from "@/lib/models";
import { buildWeeklyWorkbook } from "@/lib/export";

export const runtime = "nodejs";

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
    const docs = await col.find(filter).sort({ weekStart: -1 }).limit(1000).toArray();
    const buf = await buildWeeklyWorkbook(docs);
    const date = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="janman-weekly-reports-${date}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
