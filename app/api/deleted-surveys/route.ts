import { json, handleError, requireRoles } from "@/lib/api";
import { deletedSurveysCol, ensureIndexes } from "@/lib/models";
import { buildBinFilter, publicBinEntry } from "@/lib/survey-bin";

export const runtime = "nodejs";

/** The survey bin (MIS, Programme Manager, Director). ?status=restored lists what came back. */
export async function GET(req: Request) {
  try {
    await requireRoles("director", "mis", "programme_manager");
    await ensureIndexes();
    const p = new URL(req.url).searchParams;
    const filter = buildBinFilter(p);
    const page = Math.max(Number(p.get("page")) || 1, 1);
    const pageSize = Math.min(Math.max(Number(p.get("pageSize")) || 50, 1), 200);
    const col = await deletedSurveysCol();
    const sort: Record<string, -1> = p.get("status") === "restored" ? { restoredAt: -1, _id: -1 } : { deletedAt: -1, _id: -1 };
    const [docs, total, inBin] = await Promise.all([
      col
        .find(filter, { projection: { survey: 0, cases: 0, followups: 0, closures: 0, notifications: 0 } })
        .sort(sort)
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      col.countDocuments(filter),
      col.countDocuments({ status: { $in: ["deleted", "restoring"] } }),
    ]);
    return json({
      entries: docs.map(publicBinEntry),
      total,
      page,
      pageSize,
      pages: Math.max(Math.ceil(total / pageSize), 1),
      inBin,
    });
  } catch (e) {
    return handleError(e);
  }
}
