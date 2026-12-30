import type { NoSupplierFound } from "./quotes";

/**
 * **What the panel for adding a price is sent about the others on the Item**, whose notes are
 * theirs and free text.
 *
 * Somebody finding prices for the Item reads what the others found, before ringing the same
 * suppliers. Anybody else, reaching the panel by its address, is sent their own answer and no
 * more until they are on it: not the notes, and not how much room the others' photos have left,
 * which nothing on their panel uses. It is decided before the page is sent, and not in it.
 */
export function toldBeforeAdding(
  { refusals, photoAllowance }: { refusals: NoSupplierFound[]; photoAllowance: number | null },
  finders: { id: string }[],
  readerId: string,
): { noSupplier: NoSupplierFound[]; photoAllowance: number | null } {
  return finders.some((person) => person.id === readerId)
    ? { noSupplier: refusals, photoAllowance }
    : {
        noSupplier: refusals.filter((answer) => answer.userId === readerId),
        photoAllowance: null,
      };
}
