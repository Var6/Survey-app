"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import DeleteSurveyDialog from "@/components/DeleteSurveyDialog";

/** Survey detail page (office roles): move this survey to the bin. */
export default function DeleteSurveyButton({
  surveyId,
  householdId,
  headName,
  frappeId,
  listHref,
}: {
  surveyId: string;
  householdId: string;
  headName: string | null;
  frappeId: string | null;
  listHref: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="rounded-lg border border-red-300 px-3 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/30 print:hidden"
        onClick={() => setOpen(true)}
      >
        Delete
      </button>
      {open && (
        <DeleteSurveyDialog
          surveyId={surveyId}
          householdId={householdId}
          headName={headName}
          frappeId={frappeId}
          onClose={() => setOpen(false)}
          onDeleted={(r) => {
            // replace, not push: Back must not land on the deleted survey's 404.
            router.replace(`${listHref}?deleted=${encodeURIComponent(r.householdId)}`);
            router.refresh();
          }}
          onGone={() => {
            router.replace(listHref);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
