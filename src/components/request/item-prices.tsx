import { Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { PanelLink } from "@/components/panel/panel-link";
import { Amount, useMoney, usePrice } from "@/components/request/amount";
import { ChoiceMoved } from "@/components/request/choice-moved";
import type { ClientPicture } from "@/components/request/client-pictures";
import { ChooseKey, FoundOneKey, ReopenKey } from "@/components/request/keys";
import { addKey } from "@/components/request/looks";
import { PictureLine } from "@/components/request/pictures";
import { PriceMenu } from "@/components/request/price-menu";
import { useDay } from "@/components/use-day";
import type { Names } from "@/components/tenders/request-step";
import { itemBanners, type ItemBanner } from "@/lib/comparison/ranking";
import type { QuotePhoto } from "@/lib/images/quote-photos";
import type { Quote } from "@/lib/quotes/quotes";
import { otherUnit, type RequestItem } from "@/lib/tenders/request-items";
import { cn } from "@/lib/utils";

/**
 * **What an opened item shows**: the client's pictures of it, what to know before choosing,
 * and every price with the button for it (ADR-0045).
 *
 * The prices stand cheapest first where they can be compared at all, and one ruled out stands
 * last (ADR-0007). Somebody who is not the Owner is handed their own and nothing else, so
 * nothing here has to hold back anybody's price from them.
 */
export function ItemPrices({
  tenderId,
  item,
  isOwner,
  readerId,
  names,
  photos,
  pictures,
  addHere,
  reportingCurrency,
  today,
}: {
  tenderId: string;
  item: RequestItem;
  isOwner: boolean;
  readerId: string;
  names: Names;
  photos: Map<string, QuotePhoto[]>;
  pictures: ClientPicture[];
  /** Not where the row above has the same button and there is no price between the two. */
  addHere: boolean;
  reportingCurrency: string;
  today: string;
}) {
  const t = useTranslations("tenders.request");
  const words = useTranslations("tenders");
  const sheetWords = useTranslations("comparison");
  const { prices, noSupplier } = item;
  const standing = prices.filter((quote) => quote.ruledOut === null);
  const ruledOut = prices.filter((quote) => quote.ruledOut !== null);
  const banners =
    item.sheet === null ? [] : itemBanners(item.sheet, standing, ruledOut);

  return (
    <>
      {pictures.length > 0 ? (
        <div className="item-block flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="field-label">{words("referenceImages.title")}</span>
          <PictureLine pictures={pictures} />
        </div>
      ) : null}
      {banners.map((banner, index) => (
        <p
          key={`${banner.kind}-${index}`}
          role="note"
          className="item-block text-muted-foreground text-[13px] leading-5 break-words"
        >
          <BannerWords banner={banner} unit={item.unit} today={today} />
        </p>
      ))}
      <ChoiceMoved>
        {prices.length > 0 ? (
          <ul>
            {prices.map((quote) => (
              <Price
                key={quote.id}
                tenderId={tenderId}
                item={item}
                quote={quote}
                isOwner={isOwner}
                finder={names.get(quote.sourcedByUserId) ?? quote.sourcedByName}
                photos={photos.get(quote.id) ?? []}
                reportingCurrency={reportingCurrency}
                today={today}
              />
            ))}
          </ul>
        ) : null}
      </ChoiceMoved>
      {noSupplier.map((refusal) => (
        <Refusal
          key={refusal.userId}
          {...refusal}
          mine={refusal.userId === readerId}
          // On a row that is not the Owner's, the row's own button already takes it back.
          takeBack={
            isOwner && refusal.userId === readerId ? (
              <FoundOneKey
                tenderId={tenderId}
                itemId={item.id}
                reportingCurrency={reportingCurrency}
              />
            ) : null
          }
        />
      ))}
      {prices.length === 0 && noSupplier.length === 0 ? (
        <p className="item-block text-ink-faint text-sm">
          {isOwner ? sheetWords("noQuotes") : t(item.isFinder ? "noneFromYou" : "notFinder")}
        </p>
      ) : null}
      {addHere ? (
        <PanelLink
          href={`/tenders/${tenderId}/items/${item.id}/quote`}
          className={cn(addKey, "relative ml-4 text-sm lg:ml-12 lg:gap-3")}
        >
          <Plus aria-hidden className="text-icon bg-background size-4" />
          {prices.length > 0 ? t("price.addAnother") : words("sourcing.source")}
        </PanelLink>
      ) : null}
    </>
  );
}

function Price({
  tenderId,
  item,
  quote,
  isOwner,
  finder,
  photos,
  reportingCurrency,
  today,
}: {
  tenderId: string;
  item: RequestItem;
  quote: Quote;
  isOwner: boolean;
  finder: string;
  photos: QuotePhoto[];
  reportingCurrency: string;
  today: string;
}) {
  const t = useTranslations("tenders.request.price");
  const words = useTranslations("quotes");
  const chosenWord = useTranslations("comparison")("selected");
  const format = useFormatter();
  const money = useMoney();
  const price = usePrice();
  const say = useDay(today);
  const isOut = quote.ruledOut !== null;
  const isChosen = item.chosen?.id === quote.id;
  const unit = otherUnit(item, quote);
  const lineTotal = item.lineTotals.get(quote.id);
  // Two prices from one supplier are told apart by the price, in the name of every key too.
  const called =
    item.prices.filter(({ supplierName }) => supplierName === quote.supplierName).length > 1
      ? `${quote.supplierName} (${price(quote.unitPrice, quote.currency)})`
      : quote.supplierName;
  const isConverted = quote.currency !== reportingCurrency;
  const rate = isConverted
    ? words("atRate", {
        rate: format.number(quote.fxRateApplied, { maximumFractionDigits: 4 }),
        date: say(quote.fxRateAsOf),
      })
    : null;
  // The converted figure is for comparing, which is the Owner's (ADR-0020).
  const means = [
    unit === null ? null : words("perUnit", { unit }),
    isOwner && isConverted
      ? t("about", { amount: price(quote.unitPriceReporting, reportingCurrency) })
      : null,
    isOwner && isConverted && quote.fxRateIsStale ? words("staleRate") : null,
    lineTotal === undefined
      ? null
      : lineTotal === null
        ? t("notComparable")
        : t("lineTotal", { amount: money(lineTotal, reportingCurrency, 0) }),
  ].filter((piece) => piece !== null);
  const day = say(quote.quotedAt);
  const facts = [
    quote.matchType === "alternative"
      ? { label: t("different"), value: quote.alternativeProductName }
      : null,
    quote.leadTimeDays === null
      ? null
      : { label: t("delivery"), value: words("days", { count: quote.leadTimeDays }) },
    quote.detailNotes?.trim() ? { label: t("note"), value: quote.detailNotes.trim() } : null,
  ].filter((fact) => fact !== null);

  return (
    <li className={cn("price-row", isOut && "text-ink-faint")}>
      <span
        className={cn(
          "c-supplier min-w-0 break-words lg:py-1 lg:pr-[var(--air)] lg:leading-4",
          !isOut && "lg:text-muted-foreground",
        )}
      >
        {quote.supplierName}
      </span>
      <Amount
        amount={quote.unitPrice}
        currency={quote.currency}
        strong={isChosen}
        title={rate ?? undefined}
      />
      <span
        className={cn(
          "c-who min-w-0 text-[13px] break-words lg:py-1 lg:pr-2 lg:text-sm lg:leading-4",
          isOut ? "text-ink-faint" : "text-ink-faint lg:text-muted-foreground",
        )}
      >
        {isOwner ? t("on", { name: finder, day }) : day}
      </span>
      {means.length > 0 ? (
        <span
          title={isOwner ? (rate ?? undefined) : undefined}
          className={cn(
            "c-means max-w-full min-w-0 text-xs leading-4 break-words tabular-nums min-[1241px]:pl-4",
            !isOut && "text-muted-foreground",
          )}
        >
          {means.join(" · ")}
          {isOwner && rate !== null ? <span className="sr-only">{` (${rate})`}</span> : null}
        </span>
      ) : null}
      {!isOwner ? null : isOut ? (
        <ReopenKey
          tenderId={tenderId}
          quoteId={quote.id}
          supplierName={called}
          reportingCurrency={reportingCurrency}
        />
      ) : isChosen ? (
        <span className="c-key text-muted-foreground flex items-center justify-end pr-2 text-xs font-medium">
          {chosenWord}
        </span>
      ) : (
        <ChooseKey
          tenderId={tenderId}
          itemId={item.id}
          quoteId={quote.id}
          supplierName={called}
        />
      )}
      <PriceMenu
        tenderId={tenderId}
        itemId={item.id}
        quoteId={quote.id}
        supplierName={called}
        isOwner={isOwner}
        isChosen={isChosen}
        isRuledOut={isOut}
        reportingCurrency={reportingCurrency}
      />
      {facts.length > 0 || photos.length > 0 ? (
        <dl className="c-also text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 pb-1.5 text-xs leading-4">
          {facts.map(({ label, value }) => (
            <div key={label} className="flex min-w-0 gap-1.5">
              <dt className="text-ink-faint shrink-0">{label}</dt>
              <dd className="min-w-0 break-words whitespace-pre-line">{value}</dd>
            </div>
          ))}
          {photos.length > 0 ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <dt className="text-ink-faint shrink-0">{t("photos")}</dt>
              <dd>
                <PictureLine
                  small
                  pictures={photos.map((photo, index) => ({
                    ...photo,
                    name: t("photo", { number: index + 1 }),
                  }))}
                />
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </li>
  );
}

/** Somebody looked and found nobody who sells it: an answer, and not a price missing. */
function Refusal({
  name,
  note,
  mine,
  takeBack,
}: {
  name: string;
  note: string | null;
  mine: boolean;
  takeBack: React.ReactNode;
}) {
  const t = useTranslations("quotes.noSupplier");
  const words = mine
    ? note === null
      ? t("mine")
      : t("mineWithNote", { note })
    : note === null
      ? t("by", { name })
      : t("byWithNote", { name, note });

  return (
    <div className="item-block text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <p className="min-w-0 break-words">{words}</p>
      {takeBack}
    </div>
  );
}

function BannerWords({
  banner,
  unit,
  today,
}: {
  banner: ItemBanner;
  unit: string;
  today: string;
}) {
  const t = useTranslations("comparison.banner");
  const format = useFormatter();
  const price = usePrice();
  const say = useDay(today);

  switch (banner.kind) {
    case "unit_mismatch":
      return t("unitMismatch", { unit });
    case "all_alternatives":
      return t("allAlternatives", { count: banner.quoteCount });
    case "all_ruled_out":
      return t("allRuledOut", { count: banner.quoteCount });
    case "too_close_to_call":
      return t("tooClose", {
        leader: banner.leader,
        runnerUp: banner.runnerUp,
        gap: format.number(banner.gapPct, { maximumFractionDigits: 1 }),
        supplier: banner.staleSupplier,
        date: say(banner.staleAsOf),
      });
    case "duplicate_supplier":
      return t("duplicateSupplier.body", {
        supplier: banner.supplier,
        prices: banner.quotes
          .map((quote) =>
            t("duplicateSupplier.price", {
              amount: price(quote.unitPrice, quote.currency),
              name: quote.sourcedByName,
            }),
          )
          .join(t("duplicateSupplier.and")),
      });
  }
}
