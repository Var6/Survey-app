import { json, handleError, requireRoles } from "@/lib/api";
import { restoreSurvey } from "@/lib/survey-bin";

export const runtime = "nodejs";

/** MIS, Programme Manager and Director: put a survey and its cases back. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    return json(await restoreSurvey(user, (await ctx.params).id));
  } catch (e) {
    return handleError(e);
  }
}
