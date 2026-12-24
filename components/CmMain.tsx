"use client";

import { usePathname } from "next/navigation";

/**
 * The mobiliser's content column. Forms stay narrow (easy to fill on a phone);
 * the dashboard and table pages get the same full width the office roles have.
 */
const WIDE = ["/cm", "/cm/dashboard", "/cm/groups", "/cm/camp-reports"];

export default function CmMain({ children }: { children: React.ReactNode }) {
  const path = usePathname() || "";
  const wide = WIDE.includes(path.replace(/\/$/, "") || "/cm");
  return (
    <main
      className={
        wide
          ? "mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
          : "mx-auto max-w-3xl px-4 py-6"
      }
    >
      {children}
    </main>
  );
}
