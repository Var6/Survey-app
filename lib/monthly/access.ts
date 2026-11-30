import type { Role } from "@/lib/models";

/**
 * Who may correct someone else's monthly report from the office — the ONE
 * place the rule lives. No database imports, so the API routes, the server
 * pages and the review screens all import it and can never disagree.
 *
 *   Director  — any report except their own (they write none today).
 *   MIS       — Community Mobiliser and Programme Manager reports. Never an
 *               MIS report, so their own keeps the normal author flow.
 *   Programme Manager and everyone else — none. The PM reviews, and uses
 *               "Return for correction" when a report needs changing.
 *
 * An office EDIT is only for a report that has been handed in (submitted or
 * approved): a draft or a returned report is the author's turn, and their
 * form saves the whole report, so a parallel office edit would be lost. A
 * MONTH CHANGE works on any status. Approval is never touched by either.
 */

/** Statuses on which the office may edit the answers. */
export const OFFICE_EDIT_STATUSES = ["submitted", "approved"] as const;

/** Legacy documents carry no authorRole — they are all Programme Manager reports. */
const authorOf = (authorRole: Role | string | null | undefined): string =>
  authorRole || "programme_manager";

function officeMayTouch(
  role: Role | string,
  authorRole: Role | string | null | undefined,
  isOwner: boolean
): boolean {
  // An author's own report always goes through the author's own flow.
  if (isOwner) return false;
  const author = authorOf(authorRole);
  if (role === "director") return true;
  if (role === "mis") return author === "cm" || author === "programme_manager";
  return false;
}

/** May `role` correct the answers of this report (not their own) right now? */
export function canOfficeEdit(
  role: Role | string,
  authorRole: Role | string | null | undefined,
  isOwner: boolean,
  status: string
): boolean {
  if (!(OFFICE_EDIT_STATUSES as readonly string[]).includes(status)) return false;
  return officeMayTouch(role, authorRole, isOwner);
}

/** May `role` move this report (not their own) to another month of work? Any status. */
export function canChangeMonth(
  role: Role | string,
  authorRole: Role | string | null | undefined,
  isOwner: boolean
): boolean {
  return officeMayTouch(role, authorRole, isOwner);
}
