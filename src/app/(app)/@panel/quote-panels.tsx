import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { PanelRoute } from "@/components/panel/panel-route";
import { AddQuote } from "@/components/quotes/add-quote";
import { CorrectQuote } from "@/components/quotes/correct-quote";
import type { QuotedItemFacts } from "@/components/quotes/quoted-item";
import { currentUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/calendar-date";
import { loadItemSourcingScreen } from "@/lib/quotes/item-sourcing-screen";
import { blankQuote, mayCorrectQuote, quoteAsSubmitted } from "@/lib/quotes/quote-form";
import { toldBeforeAdding } from "@/lib/quotes/told-before-adding";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { supplierOf, suppliersFor } from "@/lib/suppliers/load";
import { getTender } from "@/lib/tenders/tenders";

/*
 * What the two panels read, whichever of the two ways they were reached: pressed on a page of
 * the app, which stays underneath, or opened at their own address.
 */

export async function AddQuotePanel({
  id,
  itemId,
  supplierId,
}: {
  id: string;
  itemId: string;
  /** Arriving from a supplier that was asked, whose name is filled in. */
  supplierId?: string;
}) {
  const { user, tender, item, screen, facts } = await readItem(id, itemId);
  const told = toldBeforeAdding(screen, item.assignees, user.id);
  const store = await cookies();
  const [suggested, supplier] = item.assignees.some((person) => person.id === user.id)
    ? await Promise.all([
        // A price can be written down without them.
        suppliersFor({ itemId: item.id, timezone: screen.timezone }, store).catch(() => []),
        supplierId === undefined ? null : supplierOf(supplierId, user.orgId, store),
      ])
    : [[], null];

  return (
    <PanelRoute orgId={user.orgId}>
      <AddQuote
        item={facts}
        itemId={item.id}
        defaults={blankQuote({
          unit: item.unit,
          today: facts.today,
          reportingCurrency: tender.reportingCurrency,
        })}
        reportingCurrency={tender.reportingCurrency}
        photoAllowance={told.photoAllowance}
        asking={{
          suggested,
          picked: supplier && { id: supplier.id, name: supplier.name },
          mayAsk: item.outcome === null,
          today: facts.today,
        }}
        noSupplier={told.noSupplier}
        assignees={item.assignees}
        readerId={user.id}
      />
    </PanelRoute>
  );
}

/**
 * **Who gets here.** The Assignee who sourced the Quote, and the Tender's Owner. Anybody
 * else is sent to the form for a price of their own rather than shown one the server will
 * refuse. `updateQuote` makes the same check and is the one that decides.
 */
export async function CorrectQuotePanel({
  id,
  itemId,
  quoteId,
  photosFirst,
}: {
  id: string;
  itemId: string;
  quoteId: string;
  /** Arriving for the photos, which are behind More. */
  photosFirst: boolean;
}) {
  const { user, tender, item, screen, facts } = await readItem(id, itemId);
  // From the Quotes this reader may see on the Item in the address (ADR-0020), so another
  // Item's Quote is not found through this one, and neither is a colleague's.
  const quote = screen.quotes.find((candidate) => candidate.id === quoteId);

  if (!quote) notFound();

  if (
    !mayCorrectQuote({
      sourcedByUserId: quote.sourcedByUserId,
      callerId: user.id,
      ownerUserId: tender.ownerUserId,
    })
  ) {
    redirect(`/tenders/${tender.id}/items/${item.id}/quote`);
  }

  return (
    <PanelRoute orgId={user.orgId}>
      <CorrectQuote
        item={facts}
        itemId={item.id}
        quoteId={quote.id}
        supplierId={quote.supplierId}
        defaults={quoteAsSubmitted(quote)}
        conversion={
          quote.currency === tender.reportingCurrency
            ? null
            : {
                amount: quote.unitPriceReporting,
                rate: quote.fxRateApplied,
                asOf: quote.fxRateAsOf,
                isStale: quote.fxRateIsStale,
              }
        }
        finder={quote.sourcedByUserId === user.id ? null : quote.sourcedByName}
        isSelected={quote.id === screen.selectedQuoteId}
        photos={screen.photos.get(quote.id) ?? []}
        photoAllowance={screen.photoAllowance}
        reportingCurrency={tender.reportingCurrency}
        openMore={photosFirst}
      />
    </PanelRoute>
  );
}

async function readItem(id: string, itemId: string) {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user) redirect("/login");

  const tender = await getTender(id, user.orgId, store);

  // Another org's Tender and a deleted one are the same answer through RLS, and the same
  // answer is the right one to give.
  if (!tender) notFound();

  const at = tender.items.findIndex((candidate) => candidate.id === itemId);
  const item = tender.items[at];

  // An Item id that is not on *this* Tender is not here, whether or not it exists elsewhere.
  if (!item) notFound();

  const screen = await loadItemSourcingScreen(
    {
      tenderId: tender.id,
      tenderItemId: item.id,
      withMembers: false,
      ownerUserId: tender.ownerUserId,
      callerId: user.id,
      orgId: user.orgId,
    },
    store,
  );
  // The day the org is having, not the one the server is having (ADR-0010).
  const today = todayIn(screen.timezone, runInstantFromHeaders(await headers()));

  const facts: QuotedItemFacts = {
    tenderId: tender.id,
    reference: tender.reference,
    clientName: tender.clientName,
    internalQuoteDeadline: tender.internalQuoteDeadline,
    isLate: tender.submittedAt === null && tender.internalQuoteDeadline < today,
    number: at + 1,
    productName: item.productName,
    quantity: item.quantity,
    unit: item.unit,
    description: item.description,
    materialCode: item.materialCode,
    clientRequestNumber: item.clientRequestNumber,
    pictures: screen.referenceImages,
    today,
  };

  return { user, tender, item, screen, facts };
}
