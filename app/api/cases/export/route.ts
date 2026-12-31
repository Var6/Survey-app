import { handleError, requireRoles } from "@/lib/api";
import { caseExportResponse } from "@/lib/cases/export-file";

export const runtime = "nodejs";

/**
 * GET /api/cases/export — Excel (default) or CSV (`format=csv`) of every case
 * matching the case screen's filters. Takes the same query string as
 * GET /api/cases (module, status, segment, subcategory, settlement, priority,
 * workflow, closure, followup, cm, reviewer, from, to, q, sort, dir); the file
 * is built in lib/cases/export-file.ts with the same buildCaseFilter.
 */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    return await caseExportResponse(user, new URL(req.url).searchParams);
  } catch (e) {
    return handleError(e);
  }
}
