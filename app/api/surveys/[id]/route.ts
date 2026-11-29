import { ObjectId } from "mongodb";
import { json, handleError, requireUser, requireRoles, readJson } from "@/lib/api";
import {
  surveysCol,
  usersCol,
  nextSequence,
  type SurveyDoc,
  type SurveyStatus,
} from "@/lib/models";
import { publicSurvey } from "@/lib/serialize";
import { getSettlement, settlementLabels } from "@/lib/settlements";
import { frappeConfigured, syncSurveyById } from "@/lib/frappe";
import { after } from "next/server";
import { upsertCasesForSurvey, flagUntriggeredCases, casesRelinkedByEdit } from "@/lib/cases/store";
import { deleteSurvey, OFFICE_ROLES } from "@/lib/survey-bin";
import { audit } from "@/lib/audit";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    let _id: ObjectId;
    try {
      _id = new ObjectId(id);
    } catch {
      return json({ error: "Invalid id" }, 400);
    }

    const surveys = await surveysCol();
    const survey = await surveys.findOne({ _id });
    if (!survey) return json({ error: "Survey not found" }, 404);

    if (user.role === "cm" && String(survey.mobiliserId) !== String(user._id)) {
      return json({ error: "Forbidden" }, 403);
    }

    const users = await usersCol();
    const mobiliser = await users.findOne({ _id: survey.mobiliserId });

    return json({
      survey: {
        ...publicSurvey(survey, { mobiliserName: mobiliser?.name }),
        formVersion: survey.formVersion,
        data: survey.data,
        members: survey.members ?? [],
        children_0_3: survey.children_0_3 ?? [],
        children_4_12: survey.children_4_12 ?? [],
        youth_13_24: survey.youth_13_24 ?? [],
        gps: survey.gps ?? null,
        images: survey.images ?? [],
      },
    });
  } catch (e) {
    return handleError(e);
  }
}

const STATUSES: SurveyStatus[] = ["complete", "partial", "refused_midway"];

interface PatchBody {
  settlementCode?: string;
  formVersion?: string;
  status?: SurveyStatus;
  data?: Record<string, unknown>;
  members?: Record<string, unknown>[];
  children_0_3?: Record<string, unknown>[];
  children_4_12?: Record<string, unknown>[];
  youth_13_24?: Record<string, unknown>[];
  gps?: { lat: number; lng: number; accuracy?: number } | null;
  images?: { key: string; url: string; kind?: string }[];
  /** updatedAt of the version the form was opened on; a newer one means someone else saved. */
  expectedUpdatedAt?: string;
}

/** A push to the funder's system started this recently is still running. */
const SYNC_GRACE_MS = 2 * 60_000;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Keys (never values — answers can hold names) whose answer differs. */
function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !same(before[k], after[k]))
    .sort();
}

/**
 * Re-fill an incomplete survey, or correct a completed one (same household
 * record, same household ID). CMs can finish their own incomplete surveys;
 * MIS, Programme Manager and Director can change any survey, completed ones
 * included. A completed survey stays complete and keeps its community; every
 * such edit is marked on the survey and written to the audit trail.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    let _id: ObjectId;
    try {
      _id = new ObjectId(id);
    } catch {
      return json({ error: "Invalid id" }, 400);
    }

    const isOffice = (OFFICE_ROLES as readonly string[]).includes(user.role);
    if (!isOffice && user.role !== "cm") return json({ error: "Forbidden" }, 403);

    const surveys = await surveysCol();
    const survey = await surveys.findOne({ _id });
    if (!survey) return json({ error: "Survey not found" }, 404);

    if (user.role === "cm" && String(survey.mobiliserId) !== String(user._id)) {
      return json({ error: "Forbidden" }, 403);
    }
    const wasComplete = survey.status === "complete";
    if (wasComplete && !isOffice) {
      return json(
        { error: "पूरा हो चुका सर्वे सिर्फ़ MIS, Programme Manager या Director बदल सकते हैं / Only MIS, Programme Manager or Director can edit a completed survey" },
        403
      );
    }

    const body = await readJson<PatchBody>(req);
    const conflict = () => json({ error: "This survey was changed by someone else — reload" }, 409);
    if (
      body.expectedUpdatedAt &&
      new Date(body.expectedUpdatedAt).getTime() !== new Date(survey.updatedAt).getTime()
    ) {
      return conflict();
    }
    const inFlight = survey.sync?.inFlightAt;
    if (wasComplete && inFlight && Date.now() - inFlight.getTime() < SYNC_GRACE_MS) {
      return json(
        { error: "This survey is being sent to the funder's system right now. Try again in two minutes." },
        409
      );
    }

    const data = body.data || survey.data || {};

    // Settlement changed while re-filling → issue a fresh household ID with
    // the right prefix; otherwise the original household ID is kept. A
    // completed survey keeps its community: support records and the bin copy
    // its household ID, so a new one would leave them pointing nowhere.
    let settlementCode = survey.settlementCode;
    let householdId = survey.householdId;
    const newCode = body.settlementCode || (data.settlement_name as string) || "";
    if (newCode && newCode !== survey.settlementCode) {
      if (wasComplete) {
        return json({ error: "Community cannot change on a completed survey" }, 400);
      }
      const settlement = await getSettlement(newCode);
      if (!settlement) return json({ error: "Select a valid community" }, 400);
      const seq = await nextSequence(`hh:${newCode}`);
      householdId = `${settlement.hhPrefix}-${survey.mobiliserCode || "XX"}-${String(
        seq
      ).padStart(4, "0")}`;
      settlementCode = newCode;
    }

    // A completed survey cannot drop back to partial.
    const status: SurveyStatus = wasComplete
      ? "complete"
      : STATUSES.includes(body.status as SurveyStatus)
        ? (body.status as SurveyStatus)
        : survey.status;

    const now = new Date();
    const update: Partial<SurveyDoc> = {
      settlementCode,
      householdId,
      formVersion: body.formVersion || survey.formVersion,
      status,
      data,
      members: body.members ?? survey.members ?? [],
      children_0_3: body.children_0_3 ?? survey.children_0_3 ?? [],
      children_4_12: body.children_4_12 ?? survey.children_4_12 ?? [],
      youth_13_24: body.youth_13_24 ?? survey.youth_13_24 ?? [],
      gps: body.gps !== undefined ? body.gps : survey.gps ?? null,
      images: body.images ?? survey.images ?? [],
      updatedAt: now,
    };
    // The submit date is the first completion; later edits keep it.
    if (status === "complete" && !wasComplete) update.submittedAt = now;
    if (wasComplete) {
      update.lastEditedAt = now;
      update.lastEditedBy = { id: user._id!, name: user.name, role: user.role };
    }
    // Already in the funder's system: mark it for a re-push (the retry sweep
    // also picks it up if the push below does not finish).
    const resync = wasComplete && survey.sync?.frappeId ? { "sync.status": "pending" as const } : {};

    // Removing or reordering members would hand a worked case (and its
    // follow-up history) to a different person: refuse instead.
    if (wasComplete) {
      const relinked = await casesRelinkedByEdit({ ...survey, ...update } as SurveyDoc);
      if (relinked.length) {
        return json(
          {
            error: `This change moves case${relinked.length === 1 ? "" : "s"} ${relinked.join(", ")} (already followed up) to a different person. Keep the members in their original order, or move the survey to the bin and enter it again.`,
          },
          409
        );
      }
    }

    // Written only if nobody saved since it was read (last-writer-wins would
    // drop the other person's changes) and no push to the funder's system
    // started meanwhile (a second push would create a duplicate household).
    const syncIdle = { $or: [{ "sync.inFlightAt": { $exists: false } }, { "sync.inFlightAt": { $lt: new Date(Date.now() - SYNC_GRACE_MS) } }] };
    const res = await surveys.updateOne(
      { _id, updatedAt: survey.updatedAt ?? null, ...(wasComplete ? syncIdle : {}) } as never,
      { $set: { ...update, ...resync }, ...(wasComplete ? { $inc: { editCount: 1 } } : {}) }
    );
    if (res.matchedCount === 0) {
      // Moved to the bin between the read above and this write: don't report
      // success or derive cases for it.
      const now2 = await surveys.findOne({ _id }, { projection: { updatedAt: 1, sync: 1 } });
      if (!now2) return json({ error: "Survey not found — it may have been deleted" }, 404);
      const busy = now2.sync?.inFlightAt && Date.now() - now2.sync.inFlightAt.getTime() < SYNC_GRACE_MS;
      if (busy && String(now2.updatedAt) === String(survey.updatedAt)) {
        return json({ error: "This survey is being sent to the funder's system right now. Try again in two minutes." }, 409);
      }
      return conflict();
    }
    const updated: SurveyDoc = { ...survey, ...update };

    // Push to Frappe + derive cases only once the survey is fully done. Both
    // re-check that the survey is still live (not moved to the bin meanwhile).
    if (status === "complete") {
      const oldMembers = survey.members ?? [];
      const newMembers = update.members ?? [];
      const membersBefore = oldMembers.length;
      const membersAfter = newMembers.length;
      const changedFields = changedKeys(survey.data || {}, data);
      // Member rows are compared by position; only field names are kept.
      let membersChanged = 0;
      const memberFields = new Set<string>();
      for (let i = 0; i < Math.max(membersBefore, membersAfter); i++) {
        const keys = changedKeys(oldMembers[i] || {}, newMembers[i] || {});
        if (keys.length) membersChanged++;
        keys.forEach((k) => memberFields.add(k));
      }
      after(async () => {
        await Promise.all([
          frappeConfigured() ? syncSurveyById(_id).catch(() => {}) : null,
          (async () => {
            const cases = await upsertCasesForSurvey(updated, { announceExisting: !wasComplete }).catch(() => null);
            if (!wasComplete) return;
            // Cases whose need the edit took away are flagged for review, never closed.
            const untriggered =
              cases?.live ? await flagUntriggeredCases(_id, cases.keys, user.name).catch(() => 0) : 0;
            await audit({
              actor: user,
              action: "survey.edited",
              entityType: "survey",
              entityId: String(_id),
              ref: householdId,
              summary: `Edited completed survey: ${changedFields.length} answer${changedFields.length === 1 ? "" : "s"} changed, members ${membersBefore}→${membersAfter}${membersChanged ? ` (${membersChanged} changed)` : ""}`,
              meta: {
                changedFields,
                membersBefore,
                membersAfter,
                membersChanged,
                memberFieldsChanged: [...memberFields].sort(),
                casesCreated: cases?.created ?? 0,
                casesNoLongerTriggered: untriggered,
              },
            });
          })(),
        ]);
      });
    }

    const labels = await settlementLabels();
    return json({
      survey: publicSurvey(updated, { settlementLabel: labels[updated.settlementCode] }),
    });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * MIS, Programme Manager and Director: move a survey to the bin, with its
 * cases, their follow-ups and closures. Body: { reason }. Restorable from the
 * bin (lib/survey-bin.ts).
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager");
    const { id } = await ctx.params;
    const body = await readJson<{ reason?: unknown }>(req);
    return json(await deleteSurvey(user, id, body.reason));
  } catch (e) {
    return handleError(e);
  }
}
