import { redirect, notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import MonthlyReportPrint from "@/components/MonthlyReportPrint";
import PrintButton from "@/components/PrintButton";
import { loadMonthlyReportForUser } from "@/lib/monthly/load";
import { monthKey, monthLabel } from "@/lib/monthly/month";
import type { WeeklyStatus } from "@/lib/models";

export const metadata = { title: "Monthly report · Programme Manager" };

const STATUS_LABEL: Record<WeeklyStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  returned: "Returned",
  approved: "Approved",
};

export default async function PmMonthlyReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const loaded = await loadMonthlyReportForUser(id, user);
  if (!loaded) notFound();

  const { doc, authorName } = loaded;
  // Named for the month of WORK (filed in the month after), not the filing month.
  const month = monthKey(doc.monthStart);

  return (
    <div>
      <div className="print:hidden">
        <PageTitle
          title={`Work of ${monthLabel(month)} · ${STATUS_LABEL[doc.status]}`}
          subtitle={doc.reportId}
          back={{ href: "/pm/monthly", label: "My reports" }}
          action={<PrintButton />}
        />
      </div>
      <MonthlyReportPrint report={doc} authorName={authorName} />
    </div>
  );
}
