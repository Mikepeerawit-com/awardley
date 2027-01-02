import { Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { CSSProperties, ReactNode } from "react";

import { ItemPricing } from "@/components/comparison/item-pricing";
import { PanelLink } from "@/components/panel/panel-link";
import { Amount, placesFor, useMoney } from "@/components/request/amount";
import type { ClientPicture } from "@/components/request/client-pictures";
import { ItemMenu, PeopleKey } from "@/components/request/item-menu";
import { ItemPrices } from "@/components/request/item-prices";
import { ItemRow } from "@/components/request/item-row";
import { AddMeKey, FoundOneKey } from "@/components/request/keys";
import { addKey, rowKey } from "@/components/request/looks";
import { useDay } from "@/components/use-day";
import { ItemOutcomePicker } from "@/components/tenders/outcome-controls";
import { PeopleNames, type Names } from "@/components/tenders/request-step";
import { Button } from "@/components/ui/button";
import { ChangeFigure } from "@/components/ui/change-figure";
import { todayIn } from "@/lib/calendar-date";
import { sheetTotals } from "@/lib/comparison/pricing";
import type { QuotePhoto } from "@/lib/images/quote-photos";
import type { Member } from "@/lib/org/members";
import { itemOutcomes } from "@/lib/tenders/outcome";
import type { WaitingAsk } from "@/lib/suppliers/load";
import type { RequestState } from "@/lib/tenders/next-step";
import { otherUnit, outcomeNews, type RequestItem } from "@/lib/tenders/request-items";
import { cn } from "@/lib/utils";

/**
 * **The items, one to a row, and under an opened one the prices found for it** (ADR-0045).
 *
 * The Owner's rows carry the price chosen; anybody else's say only how many prices are their
 * own. That difference is not made here. `lib/tenders/request-items` works a row out from what
 * the reader was given, and somebody who is not the Owner was given nobody else's (ADR-0020).
 */
export function RequestItems({
  tenderId,
  items,
  state,
  isOwner,
  isSent,
  moneyLayer,
  groupMark,
  readerId,
  members,
  names,
  photos,
  pictures,
  asks,
  reportingCurrency,
  today,
  timezone,
}: {
  tenderId: string;
  items: RequestItem[];
  state: RequestState;
  isOwner: boolean;
  isSent: boolean;
  /** Whether the plan has costs and selling prices, and the reader may see them. */
  moneyLayer: boolean;
  /** Which WeCom group a win or a loss is also posted in, if any. Null for a colleague. */
  groupMark: string | null;
  readerId: string;
  members: Member[];
  names: Names;
  photos: Map<string, QuotePhoto[]>;
  pictures: ClientPicture[];
  /** Who was asked and has given no price yet, as far as this reader is told. */
  asks: WaitingAsk[];
  reportingCurrency: string;
  today: string;
  timezone: string;
}) {
  const t = useTranslations("tenders");
  const quoteWords = useTranslations("quotes");
  const supplierWord = useTranslations("comparison.quote")("supplier");
  const askWords = useTranslations("suppliers.ask");
  const format = useFormatter();
  const say = useDay(today);

  return (
    <section id="items" aria-labelledby="items-title" className="scroll-mt-14 lg:scroll-mt-0">
      <div className="bg-band flex min-h-11 items-center gap-2 py-2 pr-4 pl-10 lg:min-h-8 lg:py-1 lg:pr-11 lg:pl-12">
        <h2 id="items-title" className="type-group shrink-0">
          {t("item.plural")}
        </h2>
        <span className="text-ink-faint min-w-0 text-xs">
          <Coverage items={items} state={state} isOwner={isOwner} />
        </span>
      </div>
      <div className="items text-sm" style={columns(items, format.number)}>
        <div
          aria-hidden
          // The size of the rows' own words, because the columns are measured in characters.
          className="item-cols text-muted-foreground h-10 !items-end pb-1.5 whitespace-nowrap *:text-xs *:leading-4"
        >
          <span className="col-start-2 col-end-4">{t("item.productName")}</span>
          <span className="col-start-4">{t("item.quantity")}</span>
          <span className="col-start-5 whitespace-normal">{t("assignees.title")}</span>
          <span className="col-start-6 text-right">
            {t(isOwner ? "request.columns.supplierPrice" : "request.columns.yourPrices")}
            <span className="text-ink-faint block">{t("request.columns.each")}</span>
          </span>
          {isOwner ? (
            <span className="col-start-7 overflow-hidden pl-4 max-[1241px]:hidden">
              {supplierWord}
            </span>
          ) : null}
        </div>
        <ul>
          {items.map((item) => (
            <ItemRow
              key={item.id}
              itemId={item.id}
              number={item.number}
              name={item.productName}
              cells={cells(item)}
              rowKey={keyOf(item)}
              openKey={openKeyOf(item)}
              menu={
                <ItemMenu
                  tenderId={tenderId}
                  itemId={item.id}
                  number={item.number}
                  assignees={item.assignees}
                  members={members}
                  readerId={readerId}
                  isOwner={isOwner}
                />
              }
            >
              {opened(item)}
            </ItemRow>
          ))}
        </ul>
      </div>
      <PanelLink
        href={`/tenders/${tenderId}/items/add`}
        className={cn(addKey, "mb-3 ml-4 text-sm lg:ml-12 lg:h-8 lg:gap-3")}
      >
        <Plus aria-hidden className="text-icon size-4" />
        {t("item.add")}
      </PanelLink>
      {isOwner && moneyLayer ? (
        <Totals
          items={items}
          reportingCurrency={reportingCurrency}
        />
      ) : null}
    </section>
  );

  /** How many, who, and the price chosen or what stands in its place. */
  function cells(item: RequestItem) {
    const { chosen, words, prices } = item;
    const unit = chosen === null ? null : otherUnit(item, chosen);
    const found = prices.length > 0 ? t("request.found", { count: prices.length }) : null;
    const people = item.assignees.map((person) => person.id);
    // Still an item without a price, in everything that is counted.
    const asked = words === "none" ? asks.filter((ask) => ask.itemId === item.id) : [];

    return (
      <>
        <span className="c-line text-ink-faint lg:text-muted-foreground text-[13px] lg:text-sm">
          <span className="c-quantity min-w-0 break-words lg:grid lg:grid-cols-[var(--q)_minmax(0,1fr)] lg:gap-x-1.5 lg:py-1 lg:leading-4">
            <span className="tabular-nums whitespace-nowrap lg:text-right">{format.number(item.quantity)}</span>{" "}
            <span className="min-w-0 break-words">{item.unit}</span>
          </span>
          <span className="c-who min-w-0 break-words lg:pr-[var(--air)] lg:leading-4">
            {isOwner ? (
              [true, false].map((phone) => (
                <span key={String(phone)} className={phone ? "lg:hidden" : "max-lg:hidden"}>
                  <PeopleKey
                    itemId={item.id}
                    title={t("request.people.title", { number: item.number })}
                    phone={phone}
                  >
                    <PeopleNames people={people} names={names} />
                  </PeopleKey>
                </span>
              ))
            ) : (
              <PeopleNames people={people} names={names} />
            )}
          </span>
          {chosen === null ? null : (
            <span className="c-supplier text-ink-faint min-w-0 px-4 py-1 text-xs leading-4 break-words">
              {chosen.supplierName}
            </span>
          )}
          {isOwner && found !== null ? (
            <span className="c-found shrink-0 lg:text-ink-faint lg:text-xs">{found}</span>
          ) : null}
        </span>
        {chosen !== null ? (
          <Amount
            amount={chosen.unitPrice}
            currency={chosen.currency}
            unit={unit === null ? null : quoteWords("perUnit", { unit })}
            strong
          />
        ) : (
          <span
            // The key beside it is the wide one, which takes "No supplier found" back.
            data-words={
              asked.length > 0 ? "asked" : !isOwner && words === "no_supplier" ? "narrow" : ""
            }
            className={cn(
              "c-price text-[13px] leading-5 lg:text-left lg:text-sm",
              asked.length > 0 ? "min-w-0 wrap-anywhere lg:py-1 lg:pr-3 lg:leading-4" : "text-right",
              asked.length === 0 && (words === "none" || words === "not_yours")
                ? "text-ink-faint"
                : "text-muted-foreground",
            )}
          >
            {asked.length > 0
              ? whoWasAsked(asked)
              : words === "yours"
                ? found
                : words === "not_yours" || words === "chosen"
                  ? null
                  : t(`request.words.${words}`)}
          </span>
        )}
      </>
    );
  }

  /** The one by name, and of several how many: who they are stands in the list of suppliers. */
  function whoWasAsked(asked: WaitingAsk[]): string {
    const [{ supplier, askedOn: on }] = asked.toSorted((a, b) => b.askedOn.localeCompare(a.askedOn));
    const said = { supplier, count: asked.length, day: say(on) };

    return asked.length === 1
      ? askWords(on === today ? "rowToday" : "row", said)
      : askWords(on === today ? "rowsToday" : "rows", said);
  }

  /** The row's own button, where the act is done from here or on a page of its own. */
  function keyOf(item: RequestItem) {
    if (!isOwner) {
      if (addsFromRow(item)) return <AddPriceKey tenderId={tenderId} item={item} />;
      if (item.words === "no_supplier") {
        return (
          <FoundOneKey
            tenderId={tenderId}
            itemId={item.id}
            reportingCurrency={reportingCurrency}
          />
        );
      }

      return item.words === "not_yours" ? (
        <AddMeKey tenderId={tenderId} itemId={item.id} readerId={readerId} />
      ) : undefined;
    }
    if (item.outcome !== null) {
      return (
        <span className="c-key text-muted-foreground flex items-center justify-end text-right text-xs leading-4 font-medium">
          {t(`outcome.value.${item.outcome}`)}
        </span>
      );
    }

    return addsFromRow(item) ? <AddPriceKey tenderId={tenderId} item={item} /> : undefined;
  }

  /** Whether "Add price" stands on the row itself. */
  function addsFromRow({ words, outcome }: RequestItem): boolean {
    return isOwner
      ? !isSent &&
          outcome === null &&
          (words === "none" || words === "all_ruled_out" || words === "no_supplier")
      : words === "none";
  }

  /** The row's button where the act is in the opened item: pressing it opens the row. */
  function openKeyOf(item: RequestItem): string | undefined {
    if (!isOwner || item.outcome !== null) return undefined;
    if (isSent) return t("request.key.answer", { count: 1 });

    return item.words === "not_chosen" || item.words === "different_only"
      ? t("request.key.choose")
      : undefined;
  }

  function opened(item: RequestItem) {
    const answer = isOwner ? (
      <div className="item-block flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span aria-hidden className="field-label">
          {t("outcome.title")}
        </span>
        <ItemOutcomePicker
          tenderId={tenderId}
          itemId={item.id}
          productName={item.productName}
          outcome={item.outcome}
          news={outcomeNews(item, { names, readerId, groupMark })}
        />
        {item.outcomeAt === null ? null : (
          <span className="field-label">
            {t("outcome.decidedOn", { date: say(todayIn(timezone, new Date(item.outcomeAt))) })}
          </span>
        )}
      </div>
    ) : null;

    return (
      <>
        {isSent ? answer : null}
        <ItemPrices
          tenderId={tenderId}
          item={item}
          isOwner={isOwner}
          readerId={readerId}
          names={names}
          photos={photos}
          addHere={item.prices.length > 0 || !addsFromRow(item)}
          pictures={pictures.filter((picture) => picture.tenderItemId === item.id)}
          reportingCurrency={reportingCurrency}
          today={today}
        />
        {isOwner && moneyLayer && item.sheet !== null ? (
          <ItemPricing tenderId={tenderId} item={item.sheet} reportingCurrency={reportingCurrency} />
        ) : null}
        {isSent ? null : answer}
      </>
    );
  }
}

/** Where a price is typed in: the panel, over this page. */
function AddPriceKey({ tenderId, item }: { tenderId: string; item: RequestItem }) {
  const t = useTranslations("tenders");

  return (
    <span className="c-key relative flex justify-end">
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        className={rowKey}
        aria-label={t("request.key.addFor", { number: item.number })}
        render={<PanelLink href={`/tenders/${tenderId}/items/${item.id}/quote`} />}
      >
        {t("sourcing.source")}
      </Button>
    </span>
  );
}

/** The one figure beside "Items": how far the request is, in the words its state calls for. */
function Coverage({
  items,
  state: { count, group, ring },
  isOwner,
}: {
  items: RequestItem[];
  state: RequestState;
  isOwner: boolean;
}) {
  const t = useTranslations("tenders");

  if (isOwner && (group === "with_client" || group === "finished")) {
    const of = (outcome: RequestItem["outcome"]) =>
      items.filter((item) => item.outcome === outcome).length;

    return (["won", "lost", "open", ...itemOutcomes.slice(2)] as const)
      .flatMap((piece) => {
        const count = of(piece === "open" ? null : piece);

        return count > 0 ? t(`request.count.${piece}`, { count }) : [];
      })
      .join(" · ");
  }
  if (count === null) return t("itemCount", { count: items.length });
  if (!isOwner) {
    const mine = items.filter((item) => item.isFinder);

    return mine.every((item) => item.prices.length > 0 || item.noSupplier.length > 0)
      ? t("request.count.answered", { total: mine.length })
      : t("request.count.own", count);
  }

  return ring === "chosen"
    ? t("request.count.chosen", { total: count.total })
    : t("request.count.priced", count);
}

/** What the client request comes to, for the plans that have costs and selling prices. */
function Totals({
  items,
  reportingCurrency,
}: {
  items: RequestItem[];
  reportingCurrency: string;
}) {
  const t = useTranslations("comparison");
  const money = useMoney();
  const totals = sheetTotals(
    items.flatMap(({ sheet, outcome }) => (sheet === null ? [] : { ...sheet, outcome })),
  );

  // Every Item not offered or cancelled: there is nothing to add up.
  if (totals.itemCount === 0) return null;

  return (
    <div className="border-hairline-soft border-t px-4 pt-3 lg:pr-11 lg:pl-12">
      <p className="text-sm font-medium">
        {t("totals.coverage", { priced: totals.pricedCount, total: totals.itemCount })}
      </p>
      <dl className="mt-2 flex flex-col gap-x-8 gap-y-2 text-sm lg:flex-row lg:flex-wrap">
        <Total label={t("totals.bidTotal")}>{money(totals.bidTotal, reportingCurrency, 0)}</Total>
        <Total label={t("totals.landedCost")}>
          {totals.landedCostProvisional
            ? t("provisional")
            : money(totals.landedCostTotal, reportingCurrency, 0)}
        </Total>
        <Total label={t("totals.margin")}>
          {totals.marginProvisional ? (
            t("provisional")
          ) : (
            <ChangeFigure
              amount={totals.marginTotal}
              currency={reportingCurrency}
              maximumFractionDigits={0}
            />
          )}
        </Total>
      </dl>
      <p className="field-label mt-3 max-w-180">
        {t("derivedNote", { currency: reportingCurrency })}
      </p>
    </div>
  );
}

function Total({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] lg:block">
      <dt className="field-label">{label}</dt>
      <dd className="money text-right font-medium lg:mt-1 lg:text-left">{children}</dd>
    </div>
  );
}

/**
 * How wide the columns of numbers have to be for this request, in characters.
 *
 * Read off the numbers themselves, so that they line up under each other down every item and
 * every price, and a request of small numbers is not spread out for the sake of a large one.
 */
function columns(
  items: RequestItem[],
  number: (value: number) => string,
): CSSProperties {
  const longest = (words: string[]) => Math.max(0, ...words.map((word) => word.length));
  const prices = items.flatMap((item) => item.prices);
  const places = placesFor(prices);
  const whole = longest(prices.map(({ unitPrice }) => number(Math.trunc(unitPrice))));

  return {
    // Half a character more: `ch` is the font's own "0", which can be narrower than its digits of
    // one width, and nothing else in 100 would make up for it.
    "--q": `max(24px, ${longest(items.map((item) => number(item.quantity))) + 0.5}ch)`,
    // The point is counted as one of the digits, which are wider.
    "--amount": `${whole + 1 + places}ch`,
    "--places": places,
    "--no": String(items.length).length,
  } as CSSProperties;
}
