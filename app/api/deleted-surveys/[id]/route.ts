import { json, handleError, requireRoles } from "@/lib/api";
import { loadEntry, publicBinEntry, purgeEntry } from "@/lib/survey-bin";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireRoles("director", "mis", "programme_manager");
    return json({ entry: publicBinEntry(await loadEntry((await ctx.params).id)) });
  } catch (e) {
    return handleError(e);
  }
}

/** Director only: remove a survey from the bin for good. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director");
    return json(await purgeEntry(user, (await ctx.params).id));
  } catch (e) {
    return handleError(e);
  }
}
