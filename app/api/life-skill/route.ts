import { json, handleError, requireRoles, readJson, HttpError } from "@/lib/api";
import { lifeSkillReportsCol, ensureIndexes, type LifeSkillReportDoc } from "@/lib/models";
import { publicLifeSkillReport } from "@/lib/serialize";
import { getSettlement } from "@/lib/settlements";
import { notifyRoles } from "@/lib/notifications";
import { audit } from "@/lib/audit";
import { clip } from "@/lib/schedule";
import { istToday } from "@/lib/time";
import { parseLinks, parseParticipants } from "@/lib/meeting-records";
import { checkReportDate, parseFiles, resolveMobiliser } from "@/lib/report-files";
import { MISSING_EVIDENCE, buildLifeSkillFilter, cleanObjectives, cleanTrainer } from "@/lib/life-skill";

export const runtime = "nodejs";

/** Life skill reports. Office roles see all; a CM sees only their own. */
export async function GET(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    const p = new URL(req.url).searchParams;
    const filter = buildLifeSkillFilter(user, p);
    const page = Math.max(Number(p.get("page")) || 1, 1);
    const pageSize = Math.min(Math.max(Number(p.get("pageSize")) || 100, 1), 200);

    const col = await lifeSkillReportsCol();
    const [docs, total, missing, sums] = await Promise.all([
      col
        .find(filter)
        .sort({ reportDate: -1, submittedAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      col.countDocuments(filter),
      // Summary of the WHOLE filtered set, not just this page.
      col.countDocuments({ $and: [filter, MISSING_EVIDENCE] }),
      col
        .aggregate<{ _id: null; participants: number }>([
          { $match: filter },
          { $group: { _id: null, participants: { $sum: "$participants" } } },
        ])
        .toArray(),
    ]);
    return json({
      records: docs.map(publicLifeSkillReport),
      total,
      page,
      pageSize,
      pages: Math.max(Math.ceil(total / pageSize), 1),
      summary: { reports: total, participants: sums[0]?.participants ?? 0, missingEvidence: missing },
    });
  } catch (e) {
    return handleError(e);
  }
}

/** A CM files a life skill report. (Office roles may enter one for a mobiliser.) */
export async function POST(req: Request) {
  try {
    const user = await requireRoles("director", "mis", "programme_manager", "cm");
    await ensureIndexes();
    const body = await readJson<Record<string, unknown>>(req);

    const reportDate = checkReportDate(body.reportDate, istToday(), "training");
    const settlementCode = clip(body.settlementCode, 60);
    const settlement = settlementCode ? await getSettlement(settlementCode) : null;
    if (!settlement) throw new HttpError(400, "Choose the tola / community");
    const mobiliser = await resolveMobiliser(user, body.cmId);

    const now = new Date();
    const doc: LifeSkillReportDoc = {
      reportDate,
      settlementCode,
      communityName: settlement.label,
      trainerName: cleanTrainer(body.trainerName),
      participants: parseParticipants(body.participants),
      objectives: cleanObjectives(body.objectives),
      challenges: clip(body.challenges, 4000) || undefined,
      attendanceFiles: parseFiles(body.attendanceFiles, "Attendance sheet"),
      attendanceLinks: parseLinks(body.attendanceLinks, "Attendance sheet"),
      photoFiles: parseFiles(body.photoFiles, "Group photo"),
      photoLinks: parseLinks(body.photoLinks, "Group photo"),
      ...mobiliser,
      source: "app",
      submittedAt: now,
      history: [{ at: now, by: user.name, note: user.role === "cm" ? "Filed" : `Entered by ${user.name}` }],
      createdAt: now,
      updatedAt: now,
    };
    const res = await (await lifeSkillReportsCol()).insertOne(doc);

    // Names stay out of the notification text.
    if (user.role === "cm") {
      await notifyRoles(
        ["mis", "programme_manager", "director"],
        {
          category: "life_skill_report",
          title: `Life skill report · ${settlement.label}`,
          body: `A life skill training in ${settlement.label} on ${reportDate} was reported (${doc.participants} participants).`,
          relatedType: "life_skill_report",
          relatedId: String(res.insertedId),
          dedupeKey: `life_skill_report:${res.insertedId}`,
        },
        { excludeUserId: user._id }
      );
    }
    await audit({
      actor: user,
      action: "life_skill_report.created",
      entityType: "life_skill_report",
      entityId: String(res.insertedId),
      ref: `${settlement.label} ${reportDate}`,
      summary: "Life skill report filed",
    });
    return json({ record: publicLifeSkillReport({ ...doc, _id: res.insertedId }) }, 201);
  } catch (e) {
    return handleError(e);
  }
}
