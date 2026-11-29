import {
  casesCol,
  surveysCol,
  nextSequence,
  type SurveyDoc,
  type CaseDoc,
} from "@/lib/models";
import { deriveCasesFromSurvey } from "./derive";
import { MODULES, firstStage, subcategoryLabel } from "./modules";
import { notifyUsers } from "@/lib/notifications";
import { maternalSegment } from "./segments";
import { ObjectId } from "mongodb";

const staffSetPriority = (c: CaseDoc) => (c.history ?? []).some((h) => /^Priority set to /.test(h.note ?? ""));

/** A case someone has already worked on: follow-ups, a closure request, closed, or moved on. */
const isWorked = (c: CaseDoc) =>
  c.closed || (c.followupCount ?? 0) > 0 || !!c.closureRequestId || (c.workflowStatus ?? "open") !== "open";

const sameName = (a?: string, b?: string) =>
  (a ?? "").trim().replace(/\s+/g, " ").toLowerCase() === (b ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Member cases are keyed by the person's position in the roster. Editing a
 * completed survey (removing or reordering members) can therefore hand a case
 * — and its follow-up history — to a different person. Returns the codes of
 * WORKED cases that the edited survey would give to someone else; an edit with
 * any such case must be refused.
 */
export async function casesRelinkedByEdit(edited: SurveyDoc): Promise<string[]> {
  if (!edited._id) return [];
  const seeds = new Map(deriveCasesFromSurvey(edited).map((s) => [s.dedupeKey, s]));
  const existing = await (await casesCol()).find({ surveyId: edited._id }).toArray();
  return existing
    .filter((c) => isWorked(c))
    .filter((c) => {
      const seed = seeds.get(c.dedupeKey);
      return seed && c.subjectName && !sameName(seed.subjectName, c.subjectName);
    })
    .map((c) => c.caseId);
}

/** False once a survey has been moved to the bin. */
async function isLive(surveyId: ObjectId | undefined): Promise<boolean> {
  if (!surveyId) return true;
  return !!(await (await surveysCol()).findOne({ _id: surveyId }, { projection: { _id: 1 } }));
}

/** Marks a case whose need an edit of its completed survey took away. */
const UNTRIGGERED = "untriggeredBySurveyEditAt";

/**
 * Derive the thematic cases for one survey and upsert them idempotently.
 * Existing cases keep their workflow state, assignee and staff-edited fields;
 * only descriptive fields are refreshed. New cases get a sequential caseId.
 * `keys` lists the dedupeKeys the survey triggers now (see flagUntriggeredCases);
 * `live` is false when the survey was in the bin and nothing was done.
 */
export async function upsertCasesForSurvey(
  survey: SurveyDoc,
  // announceExisting:false — an edit of a completed survey tells the CM only
  // about cases it creates, never again about cases that already exist (many
  // older cases have no "case opened" notice to de-duplicate against).
  opts: { notify?: boolean; announceExisting?: boolean } = {}
): Promise<{ created: number; updated: number; keys: string[]; live: boolean }> {
  // Callers run this in after() with an in-memory copy: if the survey was
  // moved to the bin meanwhile, its cases must not come back as live ones.
  if (!(await isLive(survey._id))) return { created: 0, updated: 0, keys: [], live: false };
  const seeds = deriveCasesFromSurvey(survey);
  const keys = seeds.map((s) => s.dedupeKey);
  if (!seeds.length) return { created: 0, updated: 0, keys, live: true };
  const col = await casesCol();
  const now = new Date();
  let created = 0;
  let updated = 0;
  // Tell the CM about each case on a finished survey. The notification is
  // keyed on the case, so re-saving a survey (or re-running a backfill) never
  // repeats it; historical backfills pass notify:false.
  const notifyCm = opts.notify !== false && survey.status === "complete";
  const announce = async (
    caseId: string,
    caseObjectId: unknown,
    subcategory: string,
    module: (typeof seeds)[number]["module"]
  ) => {
    if (!notifyCm || !survey.mobiliserId) return;
    await notifyUsers([survey.mobiliserId], {
      category: "case_opened",
      title: `New follow-up case ${caseId}`,
      body: `${caseId} · ${subcategoryLabel(module, subcategory)} · household ${survey.householdId}. Open it to record your follow-up.`,
      relatedType: "case",
      relatedId: String(caseObjectId),
      dedupeKey: `case_opened:${caseId}`,
    });
  };

  for (const seed of seeds) {
    const existing = await col.findOne({ dedupeKey: seed.dedupeKey });
    if (existing) {
      // A need an earlier edit took away is recorded again: drop the flag.
      const meta = (seed.meta ?? existing.meta) as Record<string, unknown> | undefined;
      const wasUntriggered = !!(existing.meta as Record<string, unknown> | undefined)?.[UNTRIGGERED];
      const freshMeta = meta && UNTRIGGERED in meta
        ? Object.fromEntries(Object.entries(meta).filter(([k]) => k !== UNTRIGGERED))
        : meta;
      await col.updateOne(
        { _id: existing._id },
        {
          ...(wasUntriggered
            ? { $push: { history: { at: now, stage: existing.stage, note: "Survey edited — this need is recorded again" } } }
            : {}),
          $set: {
            subcategory: seed.subcategory,
            title: seed.title,
            subjectName: seed.subjectName,
            // A priority set by staff on the case wins over the derived one.
            ...(staffSetPriority(existing) ? {} : { priority: seed.priority }),
            settlementCode: survey.settlementCode,
            householdId: survey.householdId,
            mobiliserId: survey.mobiliserId,
            ...(seed.segment ? { segment: seed.segment } : {}),
            meta: freshMeta,
            updatedAt: now,
          },
        }
      );
      // Older cases predate assignment: the surveying CM is responsible.
      await col.updateOne(
        { _id: existing._id, assignedCmId: { $exists: false } },
        { $set: { assignedCmId: survey.mobiliserId } }
      );
      if (opts.announceExisting !== false) {
        await announce(existing.caseId, existing._id, seed.subcategory, seed.module);
      }
      updated++;
      continue;
    }

    const prefix = MODULES[seed.module].prefix;
    const seq = await nextSequence(`case_${prefix}`);
    const stage = firstStage(seed.module);
    const doc: CaseDoc = {
      caseId: `${prefix}-${String(seq).padStart(4, "0")}`,
      module: seed.module,
      subcategory: seed.subcategory,
      title: seed.title,
      subjectName: seed.subjectName,
      priority: seed.priority,
      stage,
      closed: false,
      dedupeKey: seed.dedupeKey,
      surveyId: survey._id!,
      householdId: survey.householdId,
      settlementCode: survey.settlementCode,
      mobiliserId: survey.mobiliserId,
      dueDate: seed.dueDate,
      source: "survey_auto",
      assignedCmId: survey.mobiliserId,
      segment: seed.segment,
      workflowStatus: "open",
      followupCount: 0,
      meta: seed.meta,
      fields: {},
      history: [{ at: now, stage, note: "Auto-created from survey" }],
      createdAt: now,
      updatedAt: now,
    };
    try {
      const ins = await col.insertOne(doc);
      // The survey may have been moved to the bin while this loop ran. Checked
      // after each insert: a case inserted before the bin's sweep is swept,
      // one inserted after it is caught here.
      if (!(await isLive(survey._id))) {
        await col.deleteOne({ _id: ins.insertedId });
        break;
      }
      created++;
      await announce(doc.caseId, ins.insertedId, doc.subcategory, doc.module);
    } catch (e) {
      if ((e as { code?: number }).code === 11000) updated++;
      else throw e;
    }
  }

  return { created, updated, keys, live: true };
}

/**
 * After a completed survey is edited: open survey cases it no longer triggers
 * (not in `keepKeys`) get a history note and meta.untriggeredBySurveyEditAt so
 * staff can review them. They are never closed or deleted — many already have
 * follow-ups recorded. Each case is flagged once until it is triggered again.
 */
export async function flagUntriggeredCases(
  surveyId: ObjectId,
  keepKeys: string[],
  by?: string
): Promise<number> {
  if (!(await isLive(surveyId))) return 0;
  const col = await casesCol();
  const stale = await col
    .find({
      surveyId,
      source: "survey_auto",
      closed: { $ne: true },
      workflowStatus: { $ne: "verified_closed" },
      dedupeKey: { $nin: keepKeys },
      [`meta.${UNTRIGGERED}`]: { $exists: false },
    } as never)
    .toArray();
  const now = new Date();
  let flagged = 0;
  for (const c of stale) {
    const res = await col.updateOne(
      { _id: c._id, [`meta.${UNTRIGGERED}`]: { $exists: false } } as never,
      {
        // meta may be stored as null, so it is rewritten whole.
        $set: { meta: { ...(c.meta || {}), [UNTRIGGERED]: now }, updatedAt: now },
        $push: {
          history: {
            at: now,
            stage: c.stage,
            note: "Survey edited — this need is no longer recorded; review and close",
            ...(by ? { by } : {}),
          },
        },
      }
    );
    flagged += res.modifiedCount;
  }
  return flagged;
}

/**
 * Give every maternal case that predates the pregnant / newborn split its
 * segment, read from the pregnancy month on its survey. Additive and
 * idempotent: it only touches cases with no segment yet, never notifies, and
 * never changes anything else. Runs by itself the first time the dashboard
 * is opened after the split, so nobody has to remember a button.
 */
export async function classifyMaternalCases(): Promise<{ classified: number; scanned: number }> {
  const col = await casesCol();
  const todo = await col
    .find({ module: "maternal", segment: null } as never, { projection: { surveyId: 1 } })
    .limit(5000)
    .toArray();
  if (!todo.length) return { classified: 0, scanned: 0 };
  const surveys = await surveysCol();
  const docs = await surveys
    .find({ _id: { $in: [...new Set(todo.map((c) => String(c.surveyId)))].map((i) => new ObjectId(i)) } }, { projection: { data: 1 } })
    .toArray();
  const byId = new Map(docs.map((s) => [String(s._id), s.data || {}]));
  const ops = todo.map((c) => ({
    updateOne: {
      filter: { _id: c._id, segment: null } as never,
      update: { $set: { segment: maternalSegment((byId.get(String(c.surveyId)) || {}) as Record<string, unknown>) } },
    },
  }));
  const res = await col.bulkWrite(ops, { ordered: false });
  return { classified: res.modifiedCount, scanned: todo.length };
}

/** Regenerate cases from every survey (safe to run repeatedly). */
export async function backfillAllCases(): Promise<{
  surveys: number;
  created: number;
  updated: number;
}> {
  const surveys = await surveysCol();
  const cursor = surveys.find({});
  let sc = 0;
  let created = 0;
  let updated = 0;
  for await (const survey of cursor) {
    sc++;
    const r = await upsertCasesForSurvey(survey as SurveyDoc, { notify: false });
    created += r.created;
    updated += r.updated;
  }
  return { surveys: sc, created, updated };
}
