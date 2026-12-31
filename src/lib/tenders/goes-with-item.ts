import "server-only";

import type { Member } from "@/lib/org/members";
import { quotesWithPhotos } from "@/lib/images/quote-photos";
import { shortNames } from "@/lib/org/short-names";
import { listQuotesByItem } from "@/lib/quotes/quotes";
import type { SessionCookieStore } from "@/lib/supabase/session-client";
import type { Tender } from "@/lib/tenders/tenders";
import { ownsTender, yourQuotes } from "@/lib/tenders/viewer";

/** How many prices one colleague gave for an Item, and whether any of them has a photo. */
export type PricesFrom = { userId: string; name: string; count: number; hasPhotos: boolean };

/**
 * **The prices that go when an Item is removed**, by Item and by who gave them, for the
 * question that is asked first (ADR-0045). The most from one colleague first.
 *
 * Whose they are and how many is the Owner's to know (ADR-0020). Anybody else is told of
 * their own and of nothing else, not even that there are more. Null when they could not be
 * read, because "none" would then be a guess.
 */
export async function pricesThatGo(
  tender: Pick<Tender, "id" | "ownerUserId"> & { items: { id: string }[] },
  members: Member[],
  callerId: string,
  store: SessionCookieStore,
): Promise<Map<string, PricesFrom[]> | null> {
  const names = shortNames(members);
  const isOwner = ownsTender({ ownerUserId: tender.ownerUserId, callerId });

  try {
    const byItem = await listQuotesByItem(
      { tenderId: tender.id, itemIds: tender.items.map((item) => item.id) },
      store,
    );

    const known = [...byItem].map(
      ([itemId, quotes]) => [itemId, isOwner ? quotes : yourQuotes(quotes, callerId)] as const,
    );
    const withPhotos = await quotesWithPhotos(
      known.flatMap(([, quotes]) => quotes.map((quote) => quote.id)),
      store,
    );

    return new Map(
      known.map(([itemId, quotes]) => {
        const from = new Map<string, PricesFrom>();

        for (const quote of quotes) {
          const userId = quote.sourcedByUserId;
          const before = from.get(userId);

          from.set(userId, {
            userId,
            name: names.get(userId) ?? quote.sourcedByName,
            count: (before?.count ?? 0) + 1,
            hasPhotos: before?.hasPhotos === true || withPhotos.has(quote.id),
          });
        }

        return [itemId, [...from.values()].sort((a, b) => b.count - a.count)];
      }),
    );
  } catch {
    return null;
  }
}
