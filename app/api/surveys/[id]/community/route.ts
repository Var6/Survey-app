import { json, handleError, requireRoles, readJson } from "@/lib/api";
import { moveSurveyCommunity } from "@/lib/survey-move";

export const runtime = "nodejs";

/**
 * MIS, Programme Manager and Director: move a survey (any status) to another
 * community. Body: { settlementCode, reason }. Issues a new household ID; see
 * lib/survey-move.ts.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const body = await readJson<{ settlementCode?: unknown; reason?: unknown }>(req);
    if (!body || typeof body !== "object") return json({ error: "Invalid request" }, 400);
    return json(await moveSurveyCommunity(user, (await ctx.params).id, body.settlementCode, body.reason));
  } catch (e) {
    return handleError(e);
  }
}
