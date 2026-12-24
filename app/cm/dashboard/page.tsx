import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import ProgrammeDashboard from "@/components/ProgrammeDashboard";

export const metadata = { title: "Dashboard · Mobiliser" };

/** A Community Mobiliser's dashboard: only the communities assigned to them, one at a time. */
export default async function CmDashboardPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const mine = user.communities || [];

  return (
    <div>
      <PageTitle
        title="मेरा डैशबोर्ड · My dashboard"
        subtitle="Your assigned communities only — choose one at a time"
      />
      {mine.length === 0 ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          No community is assigned to you yet. Ask the office to assign your communities.
        </p>
      ) : (
        <ProgrammeDashboard allowedCodes={mine} title="Community dashboard" />
      )}
    </div>
  );
}
