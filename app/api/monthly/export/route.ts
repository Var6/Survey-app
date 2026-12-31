import { json, handleError, requireRoles } from "@/lib/api";
import { ObjectId } from "mongodb";
import { monthlyReportsCol, usersCol } from "@/lib/models";
import { buildMonthlyWorkbook } from "@/lib/export";
import { buildMonthlyFilter } from "@/lib/monthly/query";
import { settlementLabels } from "@/lib/settlements";

export const runtime = "nodejs";
const MAX_ROWS = 5000;

export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    // Honour whatever is filtered on screen, like the surveys export does.
    const params = new URL(req.url).searchParams;
    const filter = buildMonthlyFilter(user, params);

    const col = await monthlyReportsCol();
    // Every matching report, or a clear message — never a silently cut file.
    const total = await col.countDocuments(filter);
    if (total > MAX_ROWS) return json({ error: `${total} reports match — too many for one file. Narrow the months.` }, 413);
    const docs = await col.find(filter).sort({ monthStart: -1, _id: -1 }).toArray();
    // The Author column shows the author's current name, as the screens do;
    // reviewers are named too. Names only — nothing else leaves the users collection.
    const ids = [...new Set(docs.flatMap((d) => [d.programmeManagerId, d.reviewedBy]).filter(Boolean).map(String))];
    const users = ids.length
      ? await (await usersCol())
          .find({ _id: { $in: ids.map((i) => new ObjectId(i)) } }, { projection: { name: 1 } })
          .toArray()
      : [];
    const userNames = Object.fromEntries(users.map((u) => [String(u._id), u.name]));
    const buf = await buildMonthlyWorkbook(
      docs.map((d) => ({ ...d, pmName: userNames[String(d.programmeManagerId)] ?? d.pmName })),
      { userNames, labels: await settlementLabels() }
    );
    const date = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="janman-monthly-reports-${date}.xlsx"`,
        "Cache-Control": "no-store",
        "X-Total-Rows": String(docs.length),
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
