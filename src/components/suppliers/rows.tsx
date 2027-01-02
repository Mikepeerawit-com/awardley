import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { PanelLink } from "@/components/panel/panel-link";
import { rowKey } from "@/components/request/looks";
import { Button } from "@/components/ui/button";
import { useDay } from "@/components/use-day";
import { daysBetween } from "@/lib/calendar-date";
import type { WaitingAsk } from "@/lib/suppliers/load";
import { cn } from "@/lib/utils";

/** A band with a name and how many there are, and the rows under it. */
export function Rows({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2
        id={id}
        className="bg-band flex min-h-7 items-center gap-2 px-4 text-[13px] leading-5 font-medium lg:min-h-8 lg:pr-5 lg:pl-12"
      >
        {title}{" "}
        <span className="text-ink-faint text-xs font-normal tabular-nums">{count}</span>
      </h2>
      {children}
    </section>
  );
}

/** One row, and the line over it from the words on the left to the edge of those on the right. */
export const row =
  "before:border-hairline-soft relative grid min-w-0 items-center gap-x-4 px-4 py-2.5 wrap-anywhere before:absolute before:inset-x-4 before:top-0 before:border-t first:before:hidden lg:gap-x-8 lg:py-2 lg:pr-5 lg:pl-12 lg:before:right-5 lg:before:left-12";

/** Where the heads stand over the first row, it has the line too. */
export const underHeads = "lg:first:before:block";

export const heads =
  "text-ink-faint grid h-8 items-center gap-x-8 pr-5 pl-12 text-xs whitespace-nowrap max-lg:hidden";

/**
 * **Asked, no price yet**: one row for each Item and supplier, the longest wait first, with the
 * button that opens the price panel for it. Not drawn with nothing in it. On the supplier's own
 * page the row begins with the Item, and leads to it.
 */
export function WaitingAsks({
  waiting,
  today,
  isOfOne = false,
}: {
  waiting: WaitingAsk[];
  today: string;
  isOfOne?: boolean;
}) {
  const t = useTranslations("suppliers");
  const tenders = useTranslations("tenders");
  const say = useDay(today);

  if (waiting.length === 0) return null;

  return (
    <Rows id="asked" title={t("asked")} count={waiting.length}>
      <ul>
        {waiting.map((ask) => {
          const count = daysBetween(ask.askedOn, today);
          const first = "font-medium after:absolute after:inset-0";

          return (
            <li
              key={`${ask.itemId} ${ask.supplierId}`}
              className={cn(
                row,
                "hover:bg-hover grid-cols-[minmax(0,1fr)_auto]",
                isOfOne
                  ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)_auto]"
                  : "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(7.5rem,max-content)]",
              )}
            >
              <div className="min-w-0 max-lg:flex max-lg:flex-col lg:contents">
                {isOfOne ? (
                  <Link
                    href={`/tenders/${ask.tenderId}?item=${ask.itemId}#item-${ask.itemId}`}
                    prefetch={false}
                    className={first}
                  >
                    {ask.item}
                  </Link>
                ) : (
                  <>
                    <Link href={`/suppliers/${ask.supplierId}`} prefetch={false} className={first}>
                      {ask.supplier}
                    </Link>
                    <span className="max-lg:text-muted-foreground max-lg:text-[13px]">{ask.item}</span>
                  </>
                )}
                <span className="text-muted-foreground max-lg:text-[13px]">
                  <span className="lg:text-foreground">{ask.reference}</span> ·{" "}
                  {count <= 0 ? t("askedToday") : t("askedOn", { day: say(ask.askedOn), count })}
                </span>
              </div>
              <span className="relative flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  className={rowKey}
                  aria-label={t("addPriceFor", { item: ask.item, supplier: ask.supplier })}
                  render={
                    <PanelLink
                      href={`/tenders/${ask.tenderId}/items/${ask.itemId}/quote?supplier=${ask.supplierId}`}
                    />
                  }
                >
                  {tenders("sourcing.source")}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    </Rows>
  );
}
