import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { childrenActivitiesCol, ensureIndexes, type ChildrenActivityDoc } from "@/lib/models";
import { publicChildrenActivity } from "@/lib/serialize";
import { getSettlement } from "@/lib/settlements";
import { notifyRoles } from "@/lib/notifications";
import { audit } from "@/lib/audit";
import { clip } from "@/lib/schedule";
import { istToday } from "@/lib/time";
import { parseLinks } from "@/lib/meeting-records";
import { checkReportDate, parseFiles, resolveMobiliser } from "@/lib/report-files";
import {
  MISSING_EVIDENCE,
  buildActivityFilter,
  cleanParentName,
  cleanPhone,
  parseChildAge,
} from "@/lib/children-activities";

export const runtime = "nodejs";

/** Children's activities. Office roles see all; a CM sees only their own. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const p = new URL(req.url).searchParams;
    const filter = buildActivityFilter(user, p);
    const page = Math.max(Number(p.get("page")) || 1, 1);
    const pageSize = Math.min(Math.max(Number(p.get("pageSize")) || 100, 1), 200);

    const col = await childrenActivitiesCol();
    const [docs, total, missing] = await Promise.all([
      col
        .find(filter)
        .sort({ activityDate: -1, submittedAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      col.countDocuments(filter),
      // Summary of the WHOLE filtered set, not just this page.
      col.countDocuments({ $and: [filter, MISSING_EVIDENCE] }),
    ]);
    return json({
      records: docs.map(publicChildrenActivity),
      total,
      page,
      pageSize,
      pages: Math.max(Math.ceil(total / pageSize), 1),
      summary: { activities: total, missingEvidence: missing },
    });
  } catch (e) {
    return handleError(e);
  }
}

/** A CM files a children's activity. (Office roles may enter one for a mobiliser.) */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    await ensureIndexes();
    const body = await readJson<Record<string, unknown>>(req);

    const activityDate = checkReportDate(body.activityDate, istToday(), "activity");
    const settlementCode = clip(body.settlementCode, 60);
    const settlement = settlementCode ? await getSettlement(settlementCode) : null;
    if (!settlement) throw new HttpError(400, "Choose the tola / community");
    const mobiliser = await resolveMobiliser(user, body.cmId);

    const now = new Date();
    const doc: ChildrenActivityDoc = {
      activityDate,
      settlementCode,
      communityName: settlement.label,
      childName: clip(body.childName, 200) || undefined,
      childAge: parseChildAge(body.childAge),
      parentName: cleanParentName(body.parentName),
      phone: cleanPhone(body.phone) || undefined,
      photoFiles: parseFiles(body.photoFiles, "Group photo"),
      photoLinks: parseLinks(body.photoLinks, "Group photo"),
      attendanceFiles: parseFiles(body.attendanceFiles, "Attendance sheet"),
      attendanceLinks: parseLinks(body.attendanceLinks, "Attendance sheet"),
      remarks: clip(body.remarks, 4000) || undefined,
      ...mobiliser,
      source: "app",
      submittedAt: now,
      history: [{ at: now, by: user.name, note: user.role === "cm" ? "Filed" : `Entered by ${user.name}` }],
      createdAt: now,
      updatedAt: now,
    };
    const res = await (await childrenActivitiesCol()).insertOne(doc);

    // Names and phone numbers stay out of the notification text.
    if (user.role === "cm") {
      await notifyRoles(
        ["mis", "programme_manager", "director"],
        {
          category: "children_activity",
          title: `Children's activity · ${settlement.label}`,
          body: `A children's activity in ${settlement.label} on ${activityDate} was filed.`,
          relatedType: "children_activity",
          relatedId: String(res.insertedId),
          dedupeKey: `children_activity:${res.insertedId}`,
        },
        { excludeUserId: user._id }
      );
    }
    await audit({
      actor: user,
      action: "children_activity.created",
      entityType: "children_activity",
      entityId: String(res.insertedId),
      ref: `${settlement.label} ${activityDate}`,
      summary: "Children's activity filed",
    });
    return json({ record: publicChildrenActivity({ ...doc, _id: res.insertedId }) }, 201);
  } catch (e) {
    return handleError(e);
  }
}
