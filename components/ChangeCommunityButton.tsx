"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import ChangeCommunityDialog from "@/components/ChangeCommunityDialog";
import { btnGhost } from "@/components/ui";

/** Survey detail page (office roles): move this survey to another community. */
export default function ChangeCommunityButton({
  surveyId,
  householdId,
  settlementCode,
}: {
  surveyId: string;
  householdId: string;
  settlementCode: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`${btnGhost} print:hidden`} onClick={() => setOpen(true)}>
        Change community
      </button>
      {open && (
        <ChangeCommunityDialog
          surveys={[{ id: surveyId, householdId, settlementCode }]}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            // Same survey, new household ID and community.
            router.refresh();
          }}
        />
      )}
    </>
  );
}
