import { useTranslations } from "next-intl";

import { OpenedItems } from "@/components/request/opened";
import { RequestDetails } from "@/components/request/request-details";
import { RequestHead } from "@/components/request/request-head";
import { RequestItems } from "@/components/request/request-items";
import { RequestMenu } from "@/components/request/request-menu";
import { RequestOrders } from "@/components/request/request-orders";
import { RequestNextStep } from "@/components/request/request-next-step";
import { Screen } from "@/components/screen";
import { shortNames } from "@/lib/org/short-names";
import {
  openedItem,
  requestItems,
  requestPageState,
  withoutPrice,
  type RequestView,
} from "@/lib/tenders/request-items";

/**
 * The page for one client request, drawn (ADR-0045). What it reads is the page's; what it says
 * is all here.
 *
 * **The Owner's and a colleague's are one page.** What differs is what each was handed
 * (`view.screen`, ADR-0020), and which keys are drawn beside it.
 */
export function RequestScreen({
  view,
  readerId,
  asked,
  today,
}: {
  view: RequestView;
  readerId: string;
  /** What the address asked to be open: an item, and an item's box of people. */
  asked: { item: string | null; people: string | null };
  /** The org's day. */
  today: string;
}) {
  const t = useTranslations("tenders");
  const { tender, members, timezone, files } = view;
  const isOwner = view.screen === "comparison";
  const items = requestItems(view, readerId);
  const state = requestPageState(view, items, readerId, today);
  const unpriced = isOwner ? withoutPrice(tender, items) : [];
  const orders = isOwner ? view.orders : null;
  const names = shortNames(members);
  const priceSheet = isOwner && view.priceSheet !== "unknown" && view.priceSheet !== null;
  const pictures = view.referenceImages.map((image, index) => ({
    ...image,
    name: t("request.picture", { number: index + 1 }),
  }));

  return (
    <OpenedItems
      key={`${asked.item}-${asked.people}`}
      item={openedItem(items, asked.item)}
      people={asked.people}
    >
      <Screen
        flush
        top={{
          kind: "back",
          href: "/tenders",
          label: t("title"),
          here: tender.reference,
          tools: (
            <RequestMenu
              tenderId={tender.id}
              owner={
                isOwner
                  ? {
                      priceSheet,
                      mayMakeQuotation: priceSheet && view.quotation === null,
                      isSent: tender.submittedAt !== null,
                      asking: {
                        finders: unpriced.map((item) => item.assignees.map(({ id }) => id)),
                        members,
                        readerId,
                      },
                    }
                  : null
              }
            />
          ),
        }}
      >
        <RequestHead
          tender={tender}
          state={state}
          isOwner={isOwner}
          isOrdering={orders !== null && orders.toOrder.length + orders.withoutPrice.length > 0}
          today={today}
          timezone={timezone}
        >
          <RequestNextStep
            tenderId={tender.id}
            step={state.step}
            items={items}
            names={names}
            quotation={isOwner ? view.quotation : null}
            orders={orders}
            today={today}
            timezone={timezone}
          />
        </RequestHead>
        {orders === null ? null : (
          <RequestOrders
            tenderId={tender.id}
            orders={orders}
            items={items}
            today={today}
            timezone={timezone}
          />
        )}
        <RequestDetails
          tender={tender}
          files={files}
          pictures={pictures}
          items={items.map(({ id, number, productName }) => ({ id, number, productName }))}
          pictureAllowance={view.pictureAllowance}
          today={today}
          timezone={timezone}
        />
        <RequestItems
          tenderId={tender.id}
          items={items}
          state={state}
          isOwner={isOwner}
          isSent={tender.submittedAt !== null}
          moneyLayer={isOwner && view.moneyLayer}
          groupMark={isOwner ? view.groupMark : null}
          readerId={readerId}
          members={members}
          names={names}
          photos={isOwner ? view.sheet.photos : view.photos}
          pictures={pictures}
          asks={view.asks}
          reportingCurrency={
            (isOwner ? view.sheet.reportingCurrency : null) ?? tender.reportingCurrency
          }
          today={today}
          timezone={timezone}
        />
      </Screen>
    </OpenedItems>
  );
}
