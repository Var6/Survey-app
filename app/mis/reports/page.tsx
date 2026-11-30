import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import ReportingHub from "@/components/ReportingHub";

export const metadata = { title: "Reports · MIS" };

export default async function MisReportsPage() {
  const user = await currentUser();
  if (!user) redirect("/login");

  return (
    <div>
      <PageTitle
        title="Reports"
        subtitle="All daily, weekly and monthly reports — choose a role, then a report type"
        back={{ href: "/mis", label: "Dashboard" }}
      />
      {/* MIS reads and exports everything, but approval stays with the
          Director (PM reports) and the Programme Manager (CM/MIS reports).
          MIS may correct a filed monthly report and change its month of
          work (canManage) — never its own, which keeps the author's flow. */}
      <ReportingHub
        canReview={false}
        canManage
        viewerRole={user.role}
        viewerId={String(user._id)}
        printBase="/mis"
      />
    </div>
  );
}
