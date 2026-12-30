"use client";

import { useCallback, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Panel } from "@/components/panel/panel";
import { EditQuoteForm } from "@/components/quotes/edit-quote-form";
import { usePrice } from "@/components/quotes/quote-fields";
import { QuotePhotoControls } from "@/components/quotes/quote-photos";
import { QuotedItem, type QuotedItemFacts } from "@/components/quotes/quoted-item";
import { useMoney } from "@/components/request/amount";
import { useDay } from "@/components/use-day";
import type { QuotePhoto } from "@/lib/images/quote-photos";
import type { SubmittedQuote } from "@/lib/quotes/quote-form";

/** A price in another currency, as it was converted when it was saved (ADR-0018). */
export type Conversion = {
  amount: number;
  rate: number;
  /** The day the rate is of. */
  asOf: string;
  /** No rate could be read for that day, and this is the last one known. */
  isStale: boolean;
};

/** **Correcting a price** in the panel it was added in (ADR-0045). */
export function CorrectQuote({
  item,
  itemId,
  quoteId,
  defaults,
  conversion,
  finder,
  isSelected,
  photos,
  photoAllowance,
  reportingCurrency,
  openMore,
}: {
  item: QuotedItemFacts;
  itemId: string;
  quoteId: string;
  defaults: SubmittedQuote;
  /** Null where the price is in the Tender's Reporting Currency. */
  conversion: Conversion | null;
  /** Who found it, where that is somebody else: the Owner may correct anybody's. */
  finder: string | null;
  isSelected: boolean;
  photos: QuotePhoto[];
  photoAllowance: number | null;
  reportingCurrency: string;
  openMore: boolean;
}) {
  const t = useTranslations("quotes");
  /** How many photos are being added or removed at this moment. */
  const [acts, setActs] = useState(0);
  const onActing = useCallback((change: 1 | -1) => setActs((now) => now + change), []);

  return (
    <Panel title={t("editTitle")} row={`item-${itemId}`}>
      <EditQuoteForm
        tenderId={item.tenderId}
        tenderItemId={itemId}
        quoteId={quoteId}
        defaults={defaults}
        isSelected={isSelected}
        reportingCurrency={reportingCurrency}
        openMore={openMore}
        about={
          <>
            <QuotedItem item={item} />
            {finder === null ? null : (
              <p className="type-quiet mb-5 break-words lg:mb-4">
                {t("sourcedBy", { name: finder })}
              </p>
            )}
          </>
        }
        converted={
          conversion === null ? null : (
            <Converted
              price={Number(defaults.unitPrice)}
              currency={defaults.currency}
              conversion={conversion}
              reportingCurrency={reportingCurrency}
              today={item.today}
            />
          )
        }
        isWaiting={acts > 0}
        photos={(isSaving) => (
          <QuotePhotoControls
            tenderId={item.tenderId}
            quoteId={quoteId}
            photos={photos}
            photoAllowance={photoAllowance}
            isSaving={isSaving}
            onActing={onActing}
          />
        )}
      />
    </Panel>
  );
}

/**
 * What the stored price came to, at which rate and of which day, and whether that was only the
 * last one known. In words, because a phone has nothing to hover over. It names the price it is
 * about, which is not the one being typed.
 */
function Converted({
  price,
  currency,
  conversion,
  reportingCurrency,
  today,
}: {
  price: number;
  currency: string;
  conversion: Conversion;
  reportingCurrency: string;
  today: string;
}) {
  const t = useTranslations("quotes");
  const format = useFormatter();
  const inWords = usePrice();
  const money = useMoney();
  const say = useDay(today);
  // As it was when the panel opened: a save refreshes the page under it.
  const [stored] = useState({ price, ...conversion });

  return (
    <p className="tabular-nums">
      {t("converted", {
        price: inWords(stored.price, currency),
        amount: money(stored.amount, reportingCurrency),
        rate: t("atRate", {
          rate: format.number(stored.rate, { maximumFractionDigits: 4 }),
          date: say(stored.asOf),
        }),
      })}
      {stored.isStale ? (
        <>
          {" · "}
          <span className="whitespace-nowrap">{t("staleRate")}</span>
        </>
      ) : null}
    </p>
  );
}
