import { json, handleError, requireRoles, HttpError } from "@/lib/api";
import { computeDashboardMetrics } from "@/lib/dashboard/metrics";
import { getSettlement } from "@/lib/settlements";

export const runtime = "nodejs";

/**
 * GET /api/dashboard/metrics[?settlement=<code>] — one community, or all when omitted.
 *
 * A Community Mobiliser may only ask for ONE of their own assigned communities
 * (the community is then counted for everyone's work in it, not just theirs);
 * any other community, or none, is refused here — the page's picker is
 * convenience, this check is the rule.
 */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const code = (new URL(req.url).searchParams.get("settlement") || "").trim();
    if (user.role === "cm") {
      if (!code) throw new HttpError(400, "Choose one of your communities");
      if (!(user.communities || []).includes(code)) {
        throw new HttpError(403, "You can only see the dashboard of your own assigned communities");
      }
    }
    if (code && !(await getSettlement(code))) throw new HttpError(400, "Unknown community");
    // Counting rights are those of the office: the CM sees the whole community, not only the cases assigned to them.
    const actor = user.role === "cm" ? { _id: user._id, role: "director" as const } : user;
    const metrics = await computeDashboardMetrics(actor, { settlementCode: code || undefined });
    return json({ metrics, at: new Date().toISOString() });
  } catch (e) {
    return handleError(e);
  }
}
