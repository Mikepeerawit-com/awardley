/**
 * One row, asked for by its id and its organisation together: `.match(inOrg(orgId, id))`.
 *
 * An id on its own is answered for whichever organisation is active when the read runs, and a
 * person can change that after the request was let in (ADR-0037). Whatever else a page or a save
 * takes from the organisation it was let in for — its day, its plan, its people — then belongs
 * to one and the row to another. Asked this way the row is not there, which is the answer
 * another organisation's row gets anyway.
 *
 * `orgId` is the caller's own from `currentUser`, never a value that was posted.
 */
export function inOrg(orgId: string, id: string): { id: string; org_id: string } {
  return { id, org_id: orgId };
}
