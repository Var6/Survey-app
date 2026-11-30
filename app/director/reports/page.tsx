import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import ReportingHub from "@/components/ReportingHub";

export const metadata = { title: "Reports · Director" };

export default async function DirectorReportsPage() {
  const user = await currentUser();
  if (!user) redirect("/login");

  return (
    <div>
      <PageTitle
        title="Reports"
        subtitle="Choose a role, then a report type — daily reports open in a calendar"
        back={{ href: "/director", label: "Overview" }}
      />
      {/* The Director may also correct a filed monthly report and change its
          month of work (canManage). */}
      <ReportingHub canManage viewerRole={user.role} viewerId={String(user._id)} />
    </div>
  );
}
