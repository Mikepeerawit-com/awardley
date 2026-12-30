import Link from "next/link";
import { useTranslations } from "next-intl";

import { PanelLink } from "@/components/panel/panel-link";
import { rowKey } from "@/components/request/looks";
import { Button } from "@/components/ui/button";
import { Measure } from "@/components/ui/screen-body";
import { useDay } from "@/components/use-day";
import type { MyWorkRow } from "@/lib/tenders/my-work";

/**
 * **My work**: the Items this reader still owes a price on, one row each, soonest first.
 *
 * The Item is the subject of the row, because it is what the reminder that summoned somebody
 * named (ADR-0021). After it, which client request it is in, and the day its price is needed.
 *
 * **"Add price" opens the form right here**, over the list, so that somebody with three prices
 * in hand writes them down without leaving it. The row itself opens the Item in its client
 * request (ADR-0045), for whoever wants to read more before ringing a supplier.
 *
 * No name is cut short: what tells two products apart is often the end of it.
 *
 * On a computer one set of columns, named once above them; on a phone two lines a row. The two
 * are one piece of markup, so nothing can be said at one width and forgotten at the other.
 *
 * **Empty is a state of this list, not a branch in the page.** The list is meant to reach zero,
 * so the sentence saying it has is drawn here, where a test can render it.
 */
export function MyWorkList({
  items,
  today,
}: {
  items: MyWorkRow[];
  /** The day in the org's timezone, resolved at the page (ADR-0010). */
  today: string;
}) {
  const t = useTranslations("myWork");
  const tenders = useTranslations("tenders");

  if (items.length === 0) {
    return (
      <div className="p-4 lg:px-12 lg:py-5">
        <Measure>
          <p className="type-quiet">{t("empty")}</p>
        </Measure>
      </div>
    );
  }

  return (
    <>
      <div
        aria-hidden
        className="work-cols text-ink-faint h-8 text-xs whitespace-nowrap max-lg:hidden"
      >
        <span>{tenders("item.productName")}</span>
        <span>{t("request")}</span>
        <span className="text-right">{tenders("internalQuoteDeadline")}</span>
      </div>
      <section aria-labelledby="prices-to-find" className="min-w-0">
        <h2
          id="prices-to-find"
          className="bg-band flex min-h-7 items-center gap-2 px-4 text-[13px] leading-5 font-medium lg:min-h-8 lg:pr-5 lg:pl-12"
        >
          {t("toFind")}{" "}
          <span className="text-ink-faint text-xs font-normal tabular-nums">{items.length}</span>
        </h2>
        <ul>
          {items.map((item) => (
            <MyWorkItem key={item.itemId} item={item} today={today} />
          ))}
        </ul>
      </section>
    </>
  );
}

function MyWorkItem({ item, today }: { item: MyWorkRow; today: string }) {
  const t = useTranslations("myWork");
  const tenders = useTranslations("tenders");
  const day = useDay(today)(item.internalQuoteDeadline);
  // Two clients ask for the same product, and read out alone neither row would say which it is.
  const name = t("rowName", { product: item.productName, reference: item.reference });
  const late =
    item.status.days < 0 ? (
      <span className="text-alarm-ink font-medium">{tenders("due.late")}</span>
    ) : null;

  return (
    <li className="work-cols hover:bg-hover max-lg:border-hairline-soft relative min-w-0 max-lg:not-first:border-t">
      <span className="flex min-w-0 items-baseline justify-between gap-2 max-lg:col-span-2 lg:pr-[var(--air)]">
        <Link
          href={`/tenders/${item.tenderId}?item=${item.itemId}#item-${item.itemId}`}
          prefetch={false}
          aria-label={name}
          className="min-w-0 font-medium break-words after:absolute after:inset-0 max-lg:tracking-[-0.01em]"
        >
          {item.productName}
        </Link>
        <span className="text-ink-faint shrink-0 text-[12px] lg:hidden">
          {late === null ? (
            t("by", { day })
          ) : (
            <>
              {late} · {day}
            </>
          )}
        </span>
      </span>
      <span className="text-muted-foreground min-w-0 text-[13px] break-words lg:pr-[var(--air)] lg:text-sm">
        <span className="text-ink-faint mr-1.5 text-xs tabular-nums">{item.reference}</span>{" "}
        {item.clientName}
      </span>
      <span className="text-muted-foreground text-right text-xs whitespace-nowrap max-lg:hidden">
        <span className="sr-only">{tenders("internalQuoteDeadline")}: </span>
        {late === null ? null : <span className="mr-2">{late}</span>}
        <time dateTime={item.internalQuoteDeadline}>{day}</time>
      </span>
      <span className="relative flex justify-end">
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          className={rowKey}
          aria-label={`${tenders("sourcing.source")}: ${name}`}
          render={
            <PanelLink href={`/tenders/${item.tenderId}/items/${item.itemId}/quote`} />
          }
        >
          {tenders("sourcing.source")}
        </Button>
      </span>
    </li>
  );
}
