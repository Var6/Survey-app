import { ObjectId } from "mongodb";
import { HttpError } from "./api";
import {
  casesCol,
  nextSequence,
  supportRecordsCol,
  surveysCol,
  type UserDoc,
} from "./models";
import { audit } from "./audit";
import { getSettlement } from "./settlements";
import { clip } from "./schedule";

/**
 * Move a survey to another community (MIS, Programme Manager, Director) — for
 * households entered under the wrong one. The household ID starts with the
 * community's prefix, so the survey gets a NEW household ID in the new
 * community; the old one is kept on the survey (previousHouseholdIds) and in
 * the audit log. The survey's cases and support records carry the household
 * ID and community too and are moved with it. A survey already sent to the
 * funder's Frappe is queued to be sent again, which updates its area there.
 */

type Actor = Pick<UserDoc, "_id" | "name" | "role">;

/** A survey whose data the funder's system is receiving right now: wait for it. */
const SYNC_GRACE_MS = 2 * 60_000;

export async function moveSurveyCommunity(user: Actor, surveyId: string, codeRaw: unknown, reasonRaw: unknown) {
  const reason = clip(reasonRaw, 300);
  if (reason.length < 5) throw new HttpError(400, "Write why the community is being changed (at least 5 characters)");
  let _id: ObjectId;
  try {
    _id = new ObjectId(surveyId);
  } catch {
    throw new HttpError(400, "Invalid survey id");
  }
  const to = await getSettlement(clip(codeRaw, 60));
  if (!to) throw new HttpError(400, "Choose the community to move this survey to");

  const surveys = await surveysCol();
  const survey = await surveys.findOne({ _id });
  if (!survey) throw new HttpError(404, "Survey not found — it may have been deleted");
  if (survey.settlementCode === to.code) throw new HttpError(400, `This survey is already in ${to.label}`);
  const inFlight = survey.sync?.inFlightAt;
  if (inFlight && Date.now() - inFlight.getTime() < SYNC_GRACE_MS) {
    throw new HttpError(409, "This survey is being sent to the funder's system right now. Try again in two minutes.");
  }

  // Same shape as a new survey's ID: <community prefix>-<mobiliser code>-<serial>.
  const seq = await nextSequence(`hh:${to.code}`);
  const newId = `${to.hhPrefix}-${survey.mobiliserCode || "XX"}-${String(seq).padStart(4, "0")}`;
  const oldId = survey.householdId;
  const from = (await getSettlement(survey.settlementCode))?.label ?? survey.settlementCode;
  const now = new Date();

  const res = await surveys.updateOne(
    { _id, updatedAt: survey.updatedAt ?? null } as never,
    {
      $set: {
        settlementCode: to.code,
        householdId: newId,
        "data.settlement_name": to.code,
        updatedAt: now,
        lastEditedAt: now,
        lastEditedBy: { id: user._id!, name: user.name, role: user.role },
        // Already in Frappe: send again so its area follows (the retry sweep picks it up too).
        ...(survey.sync?.frappeId ? { "sync.status": "pending" } : {}),
      },
      $inc: { editCount: 1 },
      $push: {
        previousHouseholdIds: { householdId: oldId, settlementCode: survey.settlementCode, movedAt: now, by: user.name, reason },
      },
    } as never
  );
  if (!res.matchedCount) {
    throw new HttpError(409, "This survey was changed by someone else meanwhile — reload and try again");
  }

  const note = `Household moved from ${from} to ${to.label} (${oldId} → ${newId})`;
  const [cases, support] = await Promise.all([
    (await casesCol()).updateMany(
      { surveyId: _id },
      {
        $set: { settlementCode: to.code, householdId: newId, updatedAt: now },
        $push: { history: { at: now, note, by: user.name } },
      } as never
    ),
    (await supportRecordsCol()).updateMany(
      { householdId: oldId },
      {
        $set: { householdId: newId, settlementCode: to.code, communityName: to.label, updatedAt: now },
        $push: { history: { at: now, by: user.name, note } },
      } as never
    ),
  ]);

  await audit({
    actor: user,
    action: "survey.community_changed",
    entityType: "survey",
    entityId: String(_id),
    ref: newId,
    summary: `${note}; ${cases.modifiedCount} case(s), ${support.modifiedCount} support record(s) moved with it`,
    meta: { from: survey.settlementCode, to: to.code, oldHouseholdId: oldId, newHouseholdId: newId },
  });
  return {
    surveyId: String(_id),
    oldHouseholdId: oldId,
    householdId: newId,
    from,
    to: to.label,
    cases: cases.modifiedCount,
    supportRecords: support.modifiedCount,
    resent: !!survey.sync?.frappeId,
  };
}
