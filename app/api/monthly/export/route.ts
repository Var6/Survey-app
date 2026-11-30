import { handleError, requireRoles } from "@/lib/api";
import { ObjectId } from "mongodb";
import { monthlyReportsCol, usersCol } from "@/lib/models";
import { buildMonthlyWorkbook } from "@/lib/export";
import { buildMonthlyFilter } from "@/lib/monthly/query";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    // Honour whatever is filtered on screen, like the surveys export does.
    const params = new URL(req.url).searchParams;
    const filter = buildMonthlyFilter(user, params);

    const col = await monthlyReportsCol();
    const docs = await col.find(filter).sort({ monthStart: -1 }).limit(1000).toArray();
    // The Author column shows the author's current name, as the screens do.
    const ids = [...new Set(docs.map((d) => String(d.programmeManagerId)))];
    const authors = ids.length
      ? await (await usersCol())
          .find({ _id: { $in: ids.map((i) => new ObjectId(i)) } }, { projection: { name: 1 } })
          .toArray()
      : [];
    const nameById = new Map(authors.map((u) => [String(u._id), u.name]));
    const buf = await buildMonthlyWorkbook(
      docs.map((d) => ({ ...d, pmName: nameById.get(String(d.programmeManagerId)) ?? d.pmName }))
    );
    const date = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="janman-monthly-reports-${date}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
