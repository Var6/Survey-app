import { Suspense } from "react";
import GroupMembersClient from "@/components/GroupMembersClient";

export const metadata = { title: "Group details · Programme Manager" };

export default function GroupsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-400">Loading…</p>}>
      <GroupMembersClient mode="staff" canEdit />
    </Suspense>
  );
}
