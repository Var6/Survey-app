import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { SETTLEMENT_BY_CODE } from "@/lib/questionnaire/settlements";
import ProgrammeDashboard from "@/components/ProgrammeDashboard";
import { countCompleteSurveys, countIncompleteSurveys } from "@/lib/dashboard/definitions";

export const metadata = { title: "Home · Mobiliser" };

/** Same definitions as every dashboard: a household is surveyed when complete. */
async function getMyStats(mobiliserId: import("mongodb").ObjectId) {
  try {
    const [complete, incomplete, unsynced] = await Promise.all([
      countCompleteSurveys({ mobiliserId }),
      countIncompleteSurveys({ mobiliserId }),
      // Only complete surveys go to Frappe, so only they can be awaiting sync.
      countCompleteSurveys({ mobiliserId, flags: "sync=unsynced" }),
    ]);
    return { complete, incomplete, unsynced };
  } catch {
    return null;
  }
}

export default async function CmHome() {
  const user = await currentUser();
  if (!user) redirect("/login");

  const stats = await getMyStats(user._id!);
  const settlements = (user.communities || [])
    .map((c) => SETTLEMENT_BY_CODE[c]?.label || c)
    .filter(Boolean);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">
          नमस्ते, {user.name}
        </h1>
        {settlements.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {settlements.map((s) => (
              <span
                key={s}
                className="rounded-full bg-teal-100 px-2.5 py-0.5 text-xs font-medium text-teal-800 dark:bg-teal-900/40 dark:text-teal-300"
              >
                {s}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            No settlements assigned yet.
          </p>
        )}
      </div>

      <Link
        href="/cm/survey/new"
        className="flex items-center justify-center rounded-2xl bg-teal-700 px-4 py-5 text-center text-base font-semibold text-white shadow-sm transition hover:bg-teal-800"
      >
        + नया सर्वे शुरू करें / Start new survey
      </Link>

      {stats && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Link
            href="/cm/surveys?status=complete"
            className="rounded-xl border border-zinc-200 bg-white p-4 transition hover:border-teal-500 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-teal-600"
          >
            <p className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">
              {stats.complete}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              My households surveyed (complete)
            </p>
          </Link>
          {stats.incomplete > 0 && (
            <Link
              href="/cm/surveys"
              className="rounded-xl border border-amber-300 bg-amber-50 p-4 transition hover:border-amber-500 dark:border-amber-900/50 dark:bg-amber-950/30"
            >
              <p className="text-2xl font-bold text-amber-700 dark:text-amber-400">
                {stats.incomplete}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Incomplete, not counted yet
              </p>
            </Link>
          )}
          <Link
            href="/cm/surveys?status=complete&sync=unsynced"
            className="rounded-xl border border-zinc-200 bg-white p-4 transition hover:border-teal-500 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-teal-600"
          >
            <p className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">
              {stats.unsynced}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Saved, awaiting sync
            </p>
          </Link>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/cm/surveys"
          className="rounded-xl border border-zinc-200 bg-white p-4 transition hover:border-teal-500 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-teal-600"
        >
          <p className="font-medium text-zinc-900 dark:text-zinc-50">
            My surveys
          </p>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Review saved households
          </p>
        </Link>
        <Link
          href="/cm/requisitions"
          className="rounded-xl border border-zinc-200 bg-white p-4 transition hover:border-teal-500 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-teal-600"
        >
          <p className="font-medium text-zinc-900 dark:text-zinc-50">
            Finance
          </p>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Request an advance or claim expenses
          </p>
        </Link>
      </div>

      {(user.communities || []).length > 0 ? (
        <ProgrammeDashboard allowedCodes={user.communities} title="Community dashboard" />
      ) : (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          No community is assigned to you yet, so the dashboard and charts cannot show. Ask the office to assign your communities.
        </p>
      )}
    </div>
  );
}
