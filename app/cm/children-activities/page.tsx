import { Suspense } from "react";
import ChildrenActivitiesClient from "@/components/ChildrenActivitiesClient";

export const metadata = { title: "Children's activities · Community Mobiliser" };

export default function ChildrenActivitiesPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-400">Loading…</p>}>
      <ChildrenActivitiesClient mode="cm" canDelete={false} />
    </Suspense>
  );
}
