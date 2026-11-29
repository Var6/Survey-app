import { ObjectId, type Filter } from "mongodb";
import { HttpError } from "./api";
import {
  casesCol,
  caseClosuresCol,
  caseFollowupsCol,
  deletedSurveysCol,
  ensureIndexes,
  notificationsCol,
  supportRecordsCol,
  surveysCol,
  usersCol,
  type DeletedSurveyDoc,
  type UserDoc,
} from "./models";
import { audit } from "./audit";
import { notifyRoles } from "./notifications";
import { getSettlement } from "./settlements";
import { clip } from "./schedule";

/**
 * The survey bin: MIS, Programme Manager and Director move a survey out of the
 * app (with a reason) and can put it back. See DeletedSurveyDoc for the shape.
 *
 * There are no multi-document transactions here, so both directions are
 * ordered so that a crash or a retry half-way never loses data:
 *   delete  — write the complete bin entry FIRST, then remove from live;
 *   restore — check every clash BEFORE writing, put dependents back first and
 *             the survey LAST, and only then mark the entry restored.
 */

export const OFFICE_ROLES = ["director", "mis", "programme_manager"] as const;
type Actor = Pick<UserDoc, "_id" | "name" | "role">;

const isDup = (e: unknown) => (e as { code?: number })?.code === 11000;

/** A survey whose data the funder's system is receiving right now: wait for it. */
const SYNC_GRACE_MS = 2 * 60_000;
/** A restore claim older than this is from an attempt that crashed. */
const RESTORE_STALE_MS = 5 * 60_000;

export async function deleteSurvey(user: Actor, surveyId: string, reasonRaw: unknown) {
  await ensureIndexes();
  const reason = clip(reasonRaw, 500);
  if (reason.length < 5) throw new HttpError(400, "Write why this survey is being deleted (at least 5 characters)");
  let _id: ObjectId;
  try {
    _id = new ObjectId(surveyId);
  } catch {
    throw new HttpError(400, "Invalid survey id");
  }

  const surveys = await surveysCol();
  const bin = await deletedSurveysCol();
  const survey = await surveys.findOne({ _id });
  if (!survey) {
    // An earlier attempt may have stopped after the survey left: finish it.
    const stuck = await bin.findOne({ surveyId: _id, status: "deleting" });
    if (!stuck) throw new HttpError(404, "Survey not found — it may already be in the bin");
    await finishDelete(stuck._id!, _id, (stuck.cases ?? []).map((c) => c._id!), stuck);
    return { binId: String(stuck._id), householdId: stuck.householdId, counts: stuck.counts, frappeId: stuck.frappeId ?? null };
  }
  const inFlight = survey.sync?.inFlightAt;
  if (inFlight && Date.now() - inFlight.getTime() < SYNC_GRACE_MS) {
    throw new HttpError(409, "This survey is being sent to the funder's system right now. Try again in two minutes.");
  }

  const cases = await (await casesCol()).find({ surveyId: _id }).toArray();
  const caseIds = cases.map((c) => c._id!);
  const caseIdStrs = caseIds.map(String);
  const [followups, closures, notifications, supportLinked, mobiliser] = await Promise.all([
    caseIds.length ? (await caseFollowupsCol()).find({ caseId: { $in: caseIds } }).toArray() : [],
    caseIds.length ? (await caseClosuresCol()).find({ caseId: { $in: caseIds } }).toArray() : [],
    caseIds.length ? (await notificationsCol()).find({ relatedType: "case", relatedId: { $in: caseIdStrs } }).toArray() : [],
    caseIds.length ? (await supportRecordsCol()).countDocuments({ caseId: { $in: caseIds } }) : 0,
    survey.mobiliserId ? (await usersCol()).findOne({ _id: survey.mobiliserId }, { projection: { name: 1 } }) : null,
  ]);

  const entry: DeletedSurveyDoc = {
    status: "deleting",
    surveyId: _id,
    householdId: survey.householdId,
    settlementCode: survey.settlementCode,
    headName: typeof survey.data?.head_name === "string" ? survey.data.head_name : undefined,
    mobiliserId: survey.mobiliserId,
    mobiliserName: mobiliser?.name,
    surveyStatus: survey.status,
    surveyCreatedAt: survey.createdAt,
    frappeId: survey.sync?.frappeId,
    reason,
    deletedAt: new Date(),
    deletedBy: { id: user._id, name: user.name, role: user.role },
    counts: {
      cases: cases.length,
      openCases: cases.filter((c) => !c.closed).length,
      followups: followups.length,
      closures: closures.length,
      // A closure is still awaiting reviewers while pending or under review.
      pendingClosures: closures.filter((c) => c.status === "pending" || c.status === "under_review").length,
      notifications: notifications.length,
      supportLinked,
    },
    survey,
    cases,
    followups,
    closures,
    notifications,
  };
  const ins = await bin.insertOne(entry);

  // Leave the live collections only if nobody changed the survey since we
  // copied it (an edit, or the funder's id landing from a sync); otherwise the
  // bin would hold a stale copy. Someone else deleting it first → 404.
  const gone = await surveys.findOneAndDelete({ _id, updatedAt: survey.updatedAt });
  if (!gone) {
    await bin.deleteOne({ _id: ins.insertedId });
    if (await surveys.findOne({ _id }, { projection: { _id: 1 } })) {
      throw new HttpError(409, "This survey changed while it was being deleted. Try again.");
    }
    throw new HttpError(404, "Survey not found — it may already be in the bin");
  }
  await finishDelete(ins.insertedId, _id, caseIds, entry);

  // The reason stays on the bin entry only: staff may name the family in it.
  await audit({
    actor: user,
    action: "survey.deleted",
    entityType: "survey",
    entityId: String(_id),
    ref: survey.householdId,
    summary: `Moved to the bin with ${cases.length} case(s)`,
    meta: { binId: String(ins.insertedId), caseIds: caseIdStrs, frappeId: entry.frappeId ?? null, counts: entry.counts },
  });
  const community = (await getSettlement(survey.settlementCode))?.label ?? survey.settlementCode;
  await notifyRoles(
    [...OFFICE_ROLES],
    {
      category: "survey_deleted",
      title: `Survey deleted · ${survey.householdId}`,
      body: `${user.name} moved survey ${survey.householdId} (${community}) and its ${cases.length} case(s) to the bin. The reason is on the bin entry.`,
      relatedType: "deleted_survey",
      relatedId: String(ins.insertedId),
      dedupeKey: `survey_deleted:${ins.insertedId}`,
    },
    { excludeUserId: user._id }
  );
  return { binId: String(ins.insertedId), householdId: survey.householdId, counts: entry.counts, frappeId: entry.frappeId ?? null };
}

/**
 * Remove from the live collections exactly what the entry holds, then flip it
 * to "deleted" (visible, restorable). Anything written for this survey's cases
 * after the copy — a case created by a background job, a follow-up synced from
 * a phone, a notification — is first copied into the entry, never just dropped.
 * Safe to run again on an entry left in "deleting".
 */
async function finishDelete(binId: ObjectId, surveyId: ObjectId, caseIds: ObjectId[], held: DeletedSurveyDoc) {
  const bin = await deletedSurveysCol();
  const sweep = async <T extends { _id?: ObjectId }>(
    field: "cases" | "followups" | "closures" | "notifications",
    col: { find: (f: object) => { toArray: () => Promise<T[]> }; deleteMany: (f: object) => Promise<unknown> },
    filter: object
  ) => {
    const have = new Set((held[field] ?? []).map((d) => String(d._id)));
    const live = await col.find(filter).toArray();
    const extra = live.filter((d) => !have.has(String(d._id)));
    if (extra.length) await bin.updateOne({ _id: binId }, { $push: { [field]: { $each: extra } } } as never);
    if (live.length) await col.deleteMany({ _id: { $in: live.map((d) => d._id!) } });
    return live;
  };
  const cases = await sweep("cases", await casesCol(), { $or: [{ _id: { $in: caseIds } }, { surveyId }] });
  const all = cases.map((c) => c._id!).concat(caseIds);
  if (all.length) {
    await sweep("followups", await caseFollowupsCol(), { caseId: { $in: all } });
    await sweep("closures", await caseClosuresCol(), { caseId: { $in: all } });
    await sweep("notifications", await notificationsCol(), { relatedType: "case", relatedId: { $in: all.map(String) } });
  }
  // Counts reflect what the entry now really holds.
  const now = await bin.findOne({ _id: binId }, { projection: { cases: 1, followups: 1, closures: 1, notifications: 1 } });
  await bin.updateOne(
    { _id: binId, status: "deleting" },
    {
      $set: {
        status: "deleted",
        "counts.cases": now?.cases?.length ?? 0,
        "counts.openCases": (now?.cases ?? []).filter((c) => !c.closed).length,
        "counts.followups": now?.followups?.length ?? 0,
        "counts.closures": now?.closures?.length ?? 0,
        "counts.pendingClosures": (now?.closures ?? []).filter((c) => c.status === "pending" || c.status === "under_review").length,
        "counts.notifications": now?.notifications?.length ?? 0,
      },
    }
  );
}

/** Put a survey and everything moved with it back, exactly as it was. */
export async function restoreSurvey(user: Actor, binId: string) {
  const entry = await loadEntry(binId);
  if (entry.status === "restored") throw new HttpError(409, "This survey has already been restored");
  if (entry.status === "deleting") throw new HttpError(409, "This survey is still being moved to the bin. Try again in a moment.");
  const survey = entry.survey;
  if (!survey) throw new HttpError(409, "This bin entry holds no survey to restore");

  // Check everything first; write nothing until it is all clear.
  const surveys = await surveysCol();
  const cases = await casesCol();
  if (!(await getSettlement(entry.settlementCode))) {
    throw new HttpError(409, `The community of this survey (${entry.settlementCode}) no longer exists. Add the community back first.`);
  }
  const liveSurvey = await surveys.findOne({ $or: [{ _id: survey._id }, { householdId: survey.householdId }] }, { projection: { _id: 1, householdId: 1 } });
  if (liveSurvey && String(liveSurvey._id) !== String(survey._id)) {
    throw new HttpError(409, `Another survey now uses household ID ${survey.householdId}. It cannot be restored over it.`);
  }
  const moved = entry.cases ?? [];
  const movedIds = moved.map((c) => c._id!);
  const movedKeys = new Set(moved.map((c) => c.dedupeKey));
  // Cases a background job created for this survey after it was binned. A bare
  // duplicate of one we are bringing back gives way to the original (which
  // keeps its history); one that already has follow-up work blocks the restore.
  const orphans = await cases.find({ surveyId: survey._id, _id: { $nin: movedIds } }).toArray();
  const dupes = orphans.filter((o) => movedKeys.has(o.dedupeKey));
  if (dupes.length) {
    const worked = await (await caseFollowupsCol()).findOne({ caseId: { $in: dupes.map((d) => d._id!) } }, { projection: { caseCode: 1 } });
    if (worked) {
      throw new HttpError(409, `Case ${worked.caseCode} was opened again for this household after it was deleted and already has follow-ups. Ask the Director to sort it out before restoring.`);
    }
  }
  const foreign = moved.length
    ? await cases.findOne({ dedupeKey: { $in: [...movedKeys] }, surveyId: { $ne: survey._id }, _id: { $nin: movedIds } }, { projection: { caseId: 1 } })
    : null;
  if (foreign) throw new HttpError(409, `Case ${foreign.caseId} belongs to another survey but clashes with this one. Restore is not possible.`);

  // Re-running after a failure skips what is already back (same _id), and a
  // duplicate notification is the same notification.
  const put = async <T extends { _id?: ObjectId }>(col: { insertMany: (d: T[], o: { ordered: boolean }) => Promise<unknown> }, docs: T[] | undefined) => {
    if (!docs?.length) return;
    try {
      await col.insertMany(docs, { ordered: false });
    } catch (e) {
      const errs = (e as { writeErrors?: { code?: number }[] }).writeErrors;
      if (!(isDup(e) && (!errs || errs.every((w) => w.code === 11000)))) throw e;
    }
  };

  // Claim the entry so a purge or a second restore cannot run alongside. A
  // claim left by a crashed attempt is taken over after a few minutes.
  const bin = await deletedSurveysCol();
  const claimed = await bin.findOneAndUpdate(
    { _id: entry._id, $or: [{ status: "deleted" }, { status: "restoring", restoringSince: { $lt: new Date(Date.now() - RESTORE_STALE_MS) } }] },
    { $set: { status: "restoring", restoringSince: new Date() } }
  );
  if (!claimed) throw new HttpError(409, "Someone else is restoring or removing this survey right now");

  try {
    if (dupes.length) {
      await cases.deleteMany({ _id: { $in: dupes.map((d) => d._id!) } });
      await (await notificationsCol()).deleteMany({ relatedType: "case", relatedId: { $in: dupes.map((d) => String(d._id)) } });
    }
    // Dependents first, the survey last: until the survey is back nothing can
    // re-derive its cases.
    await put(await caseFollowupsCol(), entry.followups);
    await put(await caseClosuresCol(), entry.closures);
    await put(await notificationsCol(), entry.notifications);
    await put(cases, moved);
    await put(surveys, [survey]);
  } catch (e) {
    // Hand the entry back: what went in stays (a retry skips it), nothing is lost.
    await bin.updateOne({ _id: entry._id, status: "restoring" }, { $set: { status: "deleted" }, $unset: { restoringSince: "" } });
    throw e;
  }

  const now = new Date();
  await bin.updateOne(
    { _id: entry._id, status: "restoring" },
    {
      $set: { status: "restored", restoredAt: now, restoredBy: { id: user._id, name: user.name, role: user.role } },
      $unset: { survey: "", cases: "", followups: "", closures: "", notifications: "", restoringSince: "" },
    }
  );
  await audit({
    actor: user,
    action: "survey.restored",
    entityType: "survey",
    entityId: String(survey._id),
    ref: survey.householdId,
    summary: `Restored from the bin with ${moved.length} case(s)`,
    meta: { binId: String(entry._id) },
  });
  await notifyRoles(
    [...OFFICE_ROLES],
    {
      category: "survey_restored",
      title: `Survey restored · ${survey.householdId}`,
      body: `${user.name} restored survey ${survey.householdId} and its ${moved.length} case(s) from the bin.`,
      relatedType: "deleted_survey",
      relatedId: String(entry._id),
      dedupeKey: `survey_restored:${entry._id}`,
    },
    { excludeUserId: user._id }
  );
  return { surveyId: String(survey._id), householdId: survey.householdId, cases: moved.length };
}

/** Director only: empty one entry from the bin for good. The funder's Frappe copy is not touched. */
export async function purgeEntry(user: Actor, binId: string) {
  const entry = await loadEntry(binId);
  if (entry.status === "restoring") throw new HttpError(409, "This survey is being restored right now");
  if (entry.status !== "deleted") throw new HttpError(409, "Only surveys still in the bin can be removed for good");
  const res =await (await deletedSurveysCol()).deleteOne({ _id: entry._id, status: "deleted" });
  if (!res.deletedCount) throw new HttpError(409, "This survey was restored or removed a moment ago");
  await audit({
    actor: user,
    action: "survey.purged",
    entityType: "survey",
    entityId: String(entry.surveyId),
    ref: entry.householdId,
    summary: `Removed from the bin for good (${entry.counts.cases} case(s))`,
    meta: { binId: String(entry._id), frappeId: entry.frappeId ?? null },
  });
  return { ok: true };
}

export async function loadEntry(binId: string) {
  let _id: ObjectId;
  try {
    _id = new ObjectId(binId);
  } catch {
    throw new HttpError(400, "Invalid id");
  }
  const entry = await (await deletedSurveysCol()).findOne({ _id });
  if (!entry) throw new HttpError(404, "Not found in the bin");
  return entry;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function buildBinFilter(p: URLSearchParams): Filter<DeletedSurveyDoc> {
  // "In the bin" includes an entry a restore has claimed; "deleting" ones are not finished yet.
  const and: Filter<DeletedSurveyDoc>[] = [p.get("status") === "restored" ? { status: "restored" } : { status: { $in: ["deleted", "restoring"] } }];
  const settlement = p.get("settlement");
  if (settlement) and.push({ settlementCode: settlement });
  const q = (p.get("q") || "").trim();
  if (q) {
    const re = { $regex: escapeRe(q), $options: "i" };
    and.push({ $or: [{ householdId: re }, { headName: re }, { reason: re }, { "deletedBy.name": re }, { mobiliserName: re }] });
  }
  return { $and: and };
}

/** What the bin list shows — never the moved survey answers themselves. */
export function publicBinEntry(e: DeletedSurveyDoc) {
  return {
    id: String(e._id),
    status: e.status,
    surveyId: String(e.surveyId),
    householdId: e.householdId,
    settlementCode: e.settlementCode,
    headName: e.headName ?? null,
    mobiliserName: e.mobiliserName ?? null,
    surveyStatus: e.surveyStatus,
    surveyCreatedAt: e.surveyCreatedAt,
    frappeId: e.frappeId ?? null,
    reason: e.reason,
    deletedAt: e.deletedAt,
    deletedBy: e.deletedBy.name,
    deletedByRole: e.deletedBy.role,
    counts: e.counts,
    restoredAt: e.restoredAt ?? null,
    restoredBy: e.restoredBy?.name ?? null,
  };
}
