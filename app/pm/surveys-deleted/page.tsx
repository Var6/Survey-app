import { Suspense } from "react";
import DeletedSurveysClient from "@/components/DeletedSurveysClient";

export const metadata = { title: "Deleted surveys · Programme Manager" };

export default function PmDeletedSurveysPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-400">Loading…</p>}>
      <DeletedSurveysClient canPurge={false} />
    </Suspense>
  );
}
