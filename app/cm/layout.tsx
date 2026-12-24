import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import AppHeader from "@/components/AppHeader";
import RoleNav from "@/components/RoleNav";
import OfflineSync from "@/components/OfflineSync";
import CmMain from "@/components/CmMain";

const NAV = [
  { href: "/cm", label: "Home" },
  { href: "/cm/dashboard", label: "Dashboard" },
  { href: "/cm/surveys", label: "Surveys" },
  { href: "/cm/cases", label: "Cases" },
  { href: "/cm/support", label: "Support form" },
  { href: "/cm/meeting-reports", label: "Meeting report" },
  { href: "/cm/meetings", label: "Plan meeting" },
  { href: "/cm/camp-reports", label: "Camp report" },
  { href: "/cm/visit-reports", label: "Visit report" },
  { href: "/cm/groups", label: "Group details" },
  { href: "/cm/children-activities", label: "Children's activities" },
  { href: "/cm/life-skill", label: "Life skill report" },
  { href: "/cm/camps", label: "My camps" },
  { href: "/cm/requisitions", label: "Finance" },
  { href: "/cm/reports", label: "Reports" },
  { href: "/cm/monthly", label: "Monthly reports" },
  { href: "/cm/profile", label: "Profile" },
];

export default async function CmLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== "cm") redirect("/director");

  return (
    <div className="min-h-full bg-zinc-50 dark:bg-black">
      <AppHeader
        name={user.name}
        roleLabel="Community Mobiliser"
        avatarUrl={user.avatarUrl}
        notificationsArea="/cm"
      />
      <RoleNav items={NAV} homeHref="/cm" />
      <CmMain>{children}</CmMain>
      <OfflineSync />
    </div>
  );
}
