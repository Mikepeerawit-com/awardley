import type { SessionUser } from "@/lib/auth/session";

/** The field a form says in which organisation it was drawn for. */
export const shownOrgField = "shownOrgId";

/**
 * Whether a save comes from a form that was drawn for another organisation.
 *
 * Some saves name nothing but the organisation the caller is in: a new Tender, an Invite, the
 * Group Robot, the FX Buffer, the plan. The Active Org is the person's and not the tab's
 * (ADR-0037), so a form can still be open on one after they have changed to another. A save
 * about a Tender, an Item or a Quote needs none of this: each belongs to one organisation, and
 * is not found from another.
 *
 * **What the form says is only ever compared.** Where to save is the caller's own Active Org,
 * and it is that same `caller` the write is then made as, so nothing can change in between.
 *
 * `undefined` is a caller with no form behind it. An action always has one, and passes on what
 * it said (`postedShownOrg`).
 */
export function shownElsewhere(
  caller: SessionUser | null,
  shownOrgId: string | undefined,
): boolean {
  return caller !== null && shownOrgId !== undefined && shownOrgId !== caller.orgId;
}
