import { ObjectId } from "mongodb";
import {
  monthlyReportsCol,
  usersCol,
  type MonthlyReportDoc,
  type UserDoc,
} from "@/lib/models";
import { monthKey, recentMonths } from "./month";

/* Server-side readers for the monthly report pages. Imports the database, so
   never pull this into a client component — use lib/monthly/month.ts there. */

/**
 * The month a NEW report should open on — always a FINISHED month, never the
 * current one. Normally the month that just finished; once that one is filed,
 * the most recent earlier month the author left open (a draft or a report
 * returned for changes), so they land back on unfinished work. When nothing
 * is open it is still the month that just finished, and the form shows its
 * "already submitted" notice rather than opening a month that has not ended.
 */
export async function suggestOpenMonth(userId: ObjectId): Promise<string> {
  const now = new Date();
  const months = recentMonths(6, now); // newest first, finished months only
  const latest = months[0];
  const oldest = months[months.length - 1];
  const col = await monthlyReportsCol();
  const docs = await col
    .find(
      {
        programmeManagerId: userId,
        monthStart: {
          $gte: new Date(`${oldest}-01T00:00:00Z`),
          $lt: nextMonthStart(latest),
        },
      },
      { projection: { monthStart: 1, status: 1 } }
    )
    .toArray();

  const byMonth = new Map<string, string[]>();
  for (const d of docs) {
    const k = monthKey(d.monthStart);
    byMonth.set(k, [...(byMonth.get(k) || []), d.status]);
  }
  const isOpen = (s: string) => s === "draft" || s === "returned";

  // The month that just finished is open when it has no report yet.
  if (!byMonth.has(latest) || byMonth.get(latest)!.some(isOpen)) return latest;
  // Otherwise only an earlier report a reviewer SENT BACK. Drafts are not
  // enough: switching months in the picker leaves empty drafts behind, and
  // reopening those is exactly the "I file October, I get September" mix-up.
  // Months with no report at all are not offered either — a mobiliser who
  // joined in October is not pushed to file for August.
  const returned = months.find((k) => (byMonth.get(k) || []).includes("returned"));
  return returned ?? latest;
}

function nextMonthStart(key: string): Date {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1));
}

/**
 * One report by id, with the access rule the read-only view relies on: the
 * Director, Programme Manager and MIS Supervisor read every report, a
 * Community Mobiliser only their own. Null when missing or not allowed.
 */
export async function loadMonthlyReportForUser(
  id: string,
  user: UserDoc
): Promise<{ doc: MonthlyReportDoc; authorName?: string } | null> {
  let _id: ObjectId;
  try {
    _id = new ObjectId(id);
  } catch {
    return null;
  }

  const col = await monthlyReportsCol();
  const doc = await col.findOne({ _id });
  if (!doc) return null;

  const isOwner = String(doc.programmeManagerId) === String(user._id);
  const readsAll =
    user.role === "director" || user.role === "programme_manager" || user.role === "mis";
  if (!readsAll && !(user.role === "cm" && isOwner)) return null;

  const users = await usersCol();
  const author = await users.findOne(
    { _id: doc.programmeManagerId },
    { projection: { name: 1 } }
  );
  return { doc, authorName: author?.name ?? doc.pmName };
}
