import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import MonthlyReportForm from "@/components/MonthlyReportForm";
import { MONTHLY_VARIANTS } from "@/lib/monthly/variants";
import { suggestOpenMonth } from "@/lib/monthly/load";
import { isMonthKey } from "@/lib/monthly/month";

export const metadata = { title: "New monthly report · Programme Manager" };

export default async function PmNewMonthlyPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[]; id?: string | string[] }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login");

  // ?id=<report id> reopens that exact report (the server checks it is the
  // caller's own); ?month=YYYY-MM reopens a chosen month; otherwise the first
  // month still open.
  const { month, id } = await searchParams;
  const reportDocId = typeof id === "string" && /^[a-f\d]{24}$/i.test(id) ? id : undefined;
  const initialMonth = reportDocId
    ? undefined
    : isMonthKey(month)
    ? month
    : await suggestOpenMonth(user._id!);

  return (
    <div>
      <PageTitle
        title={reportDocId ? "Monthly report" : "New monthly report"}
        subtitle={MONTHLY_VARIANTS.pm.subtitle}
        back={{ href: "/pm/monthly", label: "My reports" }}
      />
      {/* Keyed so a link to another report on this same page starts afresh. */}
      <MonthlyReportForm
        key={reportDocId ?? initialMonth}
        variantKey="pm"
        basePath="/pm/monthly"
        initialMonth={initialMonth}
        reportDocId={reportDocId}
      />
    </div>
  );
}
