"use client";

import { useTranslations } from "next-intl";

import { useBeneath } from "@/components/panel/beneath";
import { PictureLine } from "@/components/request/pictures";
import { useDay } from "@/components/use-day";
import type { ReferenceImage } from "@/lib/images/reference-images";

/** The Item a price is for, as much of it as somebody ringing a supplier needs. */
export type QuotedItemFacts = {
  tenderId: string;
  reference: string;
  clientName: string;
  internalQuoteDeadline: string;
  /** Past that day with the prices still wanted: nothing has gone to the client yet. */
  isLate: boolean;
  /** Its place in the client's list, from 1. */
  number: number;
  productName: string;
  quantity: number;
  unit: string;
  description: string | null;
  materialCode: string | null;
  clientRequestNumber: string | null;
  /** The client's own pictures of it. */
  pictures: ReferenceImage[];
  /** The org's day. */
  today: string;
};

/**
 * **What the price is for**, at the top of the panel: the Item, how many, and whatever the
 * client said about it. Pricing the wrong thing is a mistake nobody notices until the Bid is out.
 *
 * Over the client request itself the number of the Item is enough. Opened from anywhere else,
 * My work or a reminder, it also says whose request it is and when the price is needed, because
 * two clients ask for the same product.
 */
export function QuotedItem({ item }: { item: QuotedItemFacts }) {
  const t = useTranslations("quotes");
  const tenders = useTranslations("tenders");
  const say = useDay(item.today);
  const isOverRequest = useBeneath() === `/tenders/${item.tenderId}`;
  const { number, reference, quantity, unit, internalQuoteDeadline: due } = item;
  // A client who gave no code may have stored it as an empty one.
  const facts = [
    item.description,
    item.materialCode && tenders("item.materialCodeLine", { code: item.materialCode }),
    item.clientRequestNumber &&
      tenders("item.clientRequestNumberLine", { number: item.clientRequestNumber }),
  ].filter((fact) => fact !== null && fact !== "");

  return (
    <div className="mb-5 flex flex-col gap-1 lg:mb-4">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
        <span className="text-muted-foreground">
          {isOverRequest
            ? tenders("request.itemNumber", { number })
            : t("inRequest", { reference, number })}
        </span>{" "}
        <span className="min-w-0 font-medium break-words">{item.productName}</span>{" "}
        <span className="text-muted-foreground ml-auto min-w-0 break-words tabular-nums">
          {t("needed", { quantity, unit })}
        </span>
      </p>
      {isOverRequest ? null : (
        <p className="type-quiet min-w-0 break-words">
          {item.clientName}
          {" · "}
          {tenders.rich(item.isLate ? "when.pricesLate" : "when.prices", {
            day: say(due),
            words: (chunks) => chunks,
            late: (chunks) => <span className="text-alarm-ink font-medium">{chunks}</span>,
          })}
        </p>
      )}
      {facts.map((fact) => (
        <p key={fact} className="type-quiet min-w-0 break-words whitespace-pre-line">
          {fact}
        </p>
      ))}
      {item.pictures.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="field-label">{tenders("referenceImages.title")}</span>
          <PictureLine
            pictures={item.pictures.map((picture, index) => ({
              ...picture,
              name: tenders("request.picture", { number: index + 1 }),
            }))}
          />
        </div>
      ) : null}
    </div>
  );
}
