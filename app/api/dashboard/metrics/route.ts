import { json, handleError, requireRoles, HttpError } from "@/lib/api";
import { computeDashboardMetrics } from "@/lib/dashboard/metrics";
import { getSettlement } from "@/lib/settlements";

export const runtime = "nodejs";

/** GET /api/dashboard/metrics[?settlement=<code>] — one community, or all when omitted. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const code = (new URL(req.url).searchParams.get("settlement") || "").trim();
    if (code && !(await getSettlement(code))) throw new HttpError(400, "Unknown community");
    const metrics = await computeDashboardMetrics(user, { settlementCode: code || undefined });
    return json({ metrics, at: new Date().toISOString() });
  } catch (e) {
    return handleError(e);
  }
}
