import { Suspense } from "react";
import DeletedSurveysClient from "@/components/DeletedSurveysClient";

export const metadata = { title: "Deleted surveys · Director" };

export default function DirectorDeletedSurveysPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-400">Loading…</p>}>
      <DeletedSurveysClient canPurge={true} />
    </Suspense>
  );
}
