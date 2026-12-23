import { Suspense } from "react";
import LifeSkillClient from "@/components/LifeSkillClient";

export const metadata = { title: "Life skill reports · Director" };

export default function LifeSkillPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-400">Loading…</p>}>
      <LifeSkillClient mode="staff" canDelete />
    </Suspense>
  );
}
