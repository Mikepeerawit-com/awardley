/**
 * **The four places everybody goes, and the one thing everybody starts** (ADR-0045).
 *
 * Written once because two pieces of navigation are drawn from it, the menu at the side on
 * a computer and the bar at the bottom on a phone, and a place in one and not in the other
 * would be a place half the readers cannot find. The accounting stands before them for whoever may use
 * it.
 */
export type Place = "accounting" | "requests" | "new" | "myWork" | "suppliers" | "settings";

/**
 * Where the reader is, and whether this address *is* that place or something inside it.
 * `null` for an address that belongs to none of them.
 */
export type At = { place: Place; exactly: boolean } | null;

const roots = [
  ["/accounting", "accounting"],
  // A tab of it, at the address it has always had.
  ["/tax-invoices", "accounting"],
  // Before `/tenders`, which it is also inside.
  ["/tenders/new", "new"],
  ["/tenders", "requests"],
  ["/my-work", "myWork"],
  ["/suppliers", "suppliers"],
  ["/settings", "settings"],
] as const satisfies readonly (readonly [string, Place])[];

export function placeOf(pathname: string | null): At {
  for (const [root, place] of roots) {
    if (pathname === root) return { place, exactly: true };
    if (pathname?.startsWith(`${root}/`)) return { place, exactly: false };
  }

  return null;
}

/**
 * `page` on the place itself and `true` on whatever is inside it, which is what
 * `aria-current` has the two values for: somebody reading one client request is *in* Client
 * requests without being on it.
 */
export function current(at: At, place: Place): "page" | "true" | undefined {
  if (at?.place !== place) return undefined;

  return at.exactly ? "page" : "true";
}
