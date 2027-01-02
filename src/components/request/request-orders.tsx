import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";

import { PanelLink } from "@/components/panel/panel-link";
import { GoToItem } from "@/components/request/opened";
import { ReadAgain } from "@/components/request/read-again";
import { Button, buttonVariants } from "@/components/ui/button";
import { useDay } from "@/components/use-day";
import { todayIn } from "@/lib/calendar-date";
import type { RequestOrders as Orders } from "@/lib/orders/current";
import { groupedMoney } from "@/lib/papers/figures";
import type { RequestItem } from "@/lib/tenders/request-items";
import { cn } from "@/lib/utils";

/** **To order**, by supplier, and the orders there are. The Owner's alone (ADR-0042). */
export function RequestOrders({
  tenderId,
  orders: { toOrder, withoutPrice, orders, isUnread },
  items,
  today,
  timezone,
}: {
  tenderId: string;
  orders: Orders;
  items: RequestItem[];
  today: string;
  timezone: string;
}) {
  const t = useTranslations("purchaseOrder");
  const request = useTranslations("tenders.request");
  const draft = useTranslations("quotation")("draft");
  const format = useFormatter();
  const say = useDay(today);
  const page = `/tenders/${tenderId}/order`;
  const numbers = (ids: string[]) =>
    format.list(
      ids.map((id) => String(items.find((item) => item.id === id)?.number ?? "")),
      { type: "conjunction" },
    );

  const priceless = items.filter(({ id }) => withoutPrice.includes(id));

  return (
    <>
      {isUnread ? <ReadAgain /> : null}
      {toOrder.length + priceless.length === 0 ? null : (
        <section aria-labelledby="to-order" className="text-sm">
          <h2 id="to-order" className={band}>
            {t("toOrder")}{" "}
            {toOrder.length === 0 ? null : (
              <span className="text-ink-faint ml-2 text-xs font-normal">
                {t("suppliers", { count: suppliersIn({ toOrder }) })}
              </span>
            )}
          </h2>
          <ul className={list}>
            {toOrder.map(({ supplier, currency, items: ids, total }) => (
              <li key={ids[0]} className={row}>
                <div className="min-w-0">
                  <p className="font-medium">{supplier}</p>
                  <p className="text-muted-foreground tabular-nums">
                    {t("itemNumbers", { count: ids.length, numbers: numbers(ids) })} · {currency}
                    {total === null ? null : ` ${groupedMoney(total)}`}
                  </p>
                </div>
                <Link
                  href={`${page}?item=${ids[0]}`}
                  prefetch={false}
                  aria-label={orderFrom(t, { supplier, currency }, toOrder)}
                  className={cn(buttonVariants({ variant: "outline" }), "shrink-0")}
                >
                  {t("make")}
                </Link>
              </li>
            ))}
            {priceless.map((item) => (
              <li key={item.id} className={row}>
                <div className="min-w-0">
                  <p className="font-medium">
                    {request("itemOption", { number: item.number, name: item.productName })}
                  </p>
                  <p className="text-muted-foreground">
                    {request(`step.${lacks(item)}`, {
                      items: request(lacks(item) === "answeredUnpriced" ? "itemsFirst" : "items", {
                        count: 1,
                        numbers: String(item.number),
                      }),
                      count: 1,
                    })}
                  </p>
                </div>
                <PriceFor tenderId={tenderId} item={item} variant="outline" />
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground px-4 pt-3 pb-5 lg:px-12">
            {toOrder.length === 0 ? null : t("leaves")}
          </p>
        </section>
      )}
      {orders.length === 0 ? null : (
        <section aria-labelledby="orders" className="text-sm">
          <h2 id="orders" className={band}>
            {t("plural")}
          </h2>
          <ul className={`${list} mb-4`}>
            {orders.map(({ id, number, supplier, sentAt }) => (
              <li key={id} className={row}>
                <div className="min-w-0">
                  <Link
                    href={`${page}?of=${id}`}
                    prefetch={false}
                    className="text-signal-ink inline-flex min-h-11 items-center hover:underline lg:min-h-7"
                  >
                    {number}
                  </Link>{" "}
                  <span>{supplier}</span>
                </div>
                <span className="text-muted-foreground shrink-0">
                  {sentAt === null
                    ? draft
                    : t("sentOn", { date: say(todayIn(timezone, new Date(sentAt))) })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Why a won Item can't be ordered yet, as the step that says so. Its chosen price is gone. */
export function lacks({ words }: RequestItem): "choose" | "allRuledOut" | "answeredUnpriced" {
  if (words === "not_chosen" || words === "different_only") return "choose";

  return words === "all_ruled_out" ? "allRuledOut" : "answeredUnpriced";
}

/** The way to a price for it: among the ones there are, or a new one. */
export function PriceFor({
  tenderId,
  item,
  variant,
}: {
  tenderId: string;
  item: RequestItem;
  variant?: "outline";
}) {
  const t = useTranslations("tenders");
  const does = lacks(item) === "choose" ? t("request.key.choose") : t("sourcing.source");
  const shown = {
    variant,
    className: "shrink-0",
    "aria-label": `${does}: ${t("request.itemOption", { number: item.number, name: item.productName })}`,
  };

  return lacks(item) === "choose" ? (
    <GoToItem tenderId={tenderId} itemId={item.id} {...shown}>
      {does}
    </GoToItem>
  ) : (
    <Button
      nativeButton={false}
      {...shown}
      render={<PanelLink href={`/tenders/${tenderId}/items/${item.id}/quote`} />}
    >
      {does}
    </Button>
  );
}

/** Names the currency too where the supplier is there in two, or both orders would be called the same. */
export function orderFrom(
  t: ReturnType<typeof useTranslations<"purchaseOrder">>,
  { supplier, currency }: { supplier: string; currency: string },
  toOrder: Orders["toOrder"],
): string {
  const isOneOfTwo = toOrder.filter((one) => one.supplier === supplier).length > 1;

  return isOneOfTwo ? t("orderFromIn", { supplier, currency }) : t("orderFrom", { supplier });
}

/** One supplier can be there twice, in two currencies. */
export function suppliersIn({ toOrder }: Pick<Orders, "toOrder">): number {
  return new Set(toOrder.map(({ supplier }) => supplier)).size;
}

const band = "bg-band type-group flex min-h-11 items-center px-4 lg:min-h-8 lg:px-12";
const list = "px-4 lg:px-12";
const row =
  "border-hairline-soft flex items-center justify-between gap-3 border-b py-2.5 wrap-anywhere lg:py-2";
