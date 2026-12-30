import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { RequestLine } from "@/components/quotes/request-line";
import { Measure } from "@/components/ui/screen-body";
import { calendarDate, calendarDateFormat } from "@/lib/calendar-date";

/**
 * What the client actually asked for, above the form that prices it.
 *
 * The Assignee using this screen is standing in front of a supplier on a phone, and the
 * question they are about to answer is *how much for this*. So the screen opens by saying
 * what **this** is — the product, how many and in what unit, and whatever the client said
 * about it — before anything asks them to type a number. Pricing the wrong thing is a
 * mistake nobody notices until the Bid is out.
 *
 * The client's **Reference Images belong in this block**, not in a section of their own
 * further down: the pictures are part of the brief, and the Quote Photos that come back
 * are only judgeable next to the picture the client sent. They stay a count badge that
 * opens a lightbox rather than thumbnails (ADR-0009) — a row of thumbnails is a column of
 * megabytes on the connection this screen is read over.
 *
 * The Internal Quote Deadline sits at the bottom of the block because it is the one thing
 * here that is about *when* rather than *what*, and it is the sentence that decides
 * whether this call happens today.
 *
 * This screen draws its own brief rather than the shared `ScreenHeader`, because the
 * label above the name is doing real work here — "what the client asked for" is a claim
 * about whose words these are, and the shared header's eyebrow is a reference in mono.
 * Under the name it says whose request this is ({@link RequestLine}), because the top line
 * is one row and gives it to the way back and the product (ADR-0045).
 */
export function ItemBrief({
  clientName,
  reference,
  productName,
  quantity,
  unit,
  description,
  materialCode,
  clientRequestNumber,
  internalQuoteDeadline,
  images,
}: {
  clientName: string;
  reference: string;
  productName: string;
  quantity: number;
  unit: string;
  description: string | null;
  /** The client's own codes, for a supplier or a client who asks which line this is. */
  materialCode: string | null;
  clientRequestNumber: string | null;
  internalQuoteDeadline: string;
  /** The client's Reference Images for this Item, as a count badge. Omitted when none. */
  images?: ReactNode;
}) {
  const t = useTranslations("quotes");
  const tenders = useTranslations("tenders");
  const format = useFormatter();

  // The brief is what an Assignee reads before typing a number — a product name, a
  // quantity and the client's own sentence about it — so it is prose and sits at the
  // screen's measure rather than spanning the region (ADR-0022). It carries its own,
  // rather than being wrapped at each of the two places it is drawn, because there is no
  // composition in which a brief a metre wide is the one somebody wanted.
  //
  // Stretched, not `items-start`. A column that aligns its children to the start gives
  // each one `fit-content`, and a product name with no space in it measures at its
  // max-content width — so `break-words` never gets a constrained line box to break in,
  // and the block holds itself wider than the phone. The one child that must not stretch
  // is the image badge, which is `w-fit` in its own right.
  return (
    <Measure>
      <section className="bg-card rounded-surface shadow-surface flex min-w-0 flex-col gap-label p-4">
        <span className="field-label">{t("asked")}</span>

        <h1 className="type-display min-w-0 break-words">
          {productName}
        </h1>

        <RequestLine client={clientName} reference={reference} />

        <p className="min-w-0 font-mono text-[13px] font-medium tabular-nums break-words">
          {tenders("item.quantified", { quantity, unit })}
        </p>

        {description ? (
          <p className="type-quiet min-w-0 break-words">{description}</p>
        ) : null}

        {materialCode ? (
          <p className="type-quiet min-w-0 break-words">
            {tenders("item.materialCodeLine", { code: materialCode })}
          </p>
        ) : null}

        {clientRequestNumber ? (
          <p className="type-quiet min-w-0 break-words">
            {tenders("item.clientRequestNumberLine", { number: clientRequestNumber })}
          </p>
        ) : null}

        {images}

        <p className="text-ink-faint min-w-0 text-xs break-words">
          {tenders("internalQuoteDue", {
            date: format.dateTime(
              calendarDate(internalQuoteDeadline),
              calendarDateFormat,
            ),
          })}
        </p>
      </section>
    </Measure>
  );
}
