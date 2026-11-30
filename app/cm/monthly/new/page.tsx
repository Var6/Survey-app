import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import MonthlyReportForm from "@/components/MonthlyReportForm";
import { MONTHLY_VARIANTS } from "@/lib/monthly/variants";
import { suggestOpenMonth } from "@/lib/monthly/load";
import { isMonthKey } from "@/lib/monthly/month";

export const metadata = { title: "नई मासिक रिपोर्ट · New monthly report" };

export default async function CmNewMonthlyPage({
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
        title={reportDocId ? "मासिक रिपोर्ट" : "नई मासिक रिपोर्ट"}
        subtitle={MONTHLY_VARIANTS.cm.subtitle}
        back={{ href: "/cm/monthly", label: "मेरी रिपोर्ट" }}
      />
      {/* Keyed so a link to another report on this same page starts afresh. */}
      <MonthlyReportForm
        key={reportDocId ?? initialMonth}
        variantKey="cm"
        basePath="/cm/monthly"
        initialMonth={initialMonth}
        reportDocId={reportDocId}
      />
    </div>
  );
}
