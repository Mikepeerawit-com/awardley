import Link from "next/link";
import { useTranslations } from "next-intl";

import { PanelLink } from "@/components/panel/panel-link";
import { usePrice } from "@/components/request/amount";
import { Screen } from "@/components/screen";
import { Reaching, Said } from "@/components/suppliers/reaching";
import { heads, row, Rows, underHeads, WaitingAsks } from "@/components/suppliers/rows";
import { SupplierMenu } from "@/components/suppliers/supplier-menu";
import { Button } from "@/components/ui/button";
import { useDay, useFullDay } from "@/components/use-day";
import { groupedMoney } from "@/lib/papers/figures";
import type { SupplierPage, WaitingAsk } from "@/lib/suppliers/load";
import { cn } from "@/lib/utils";

/**
 * **One supplier** (ADR-0050): how to reach them, what is good to know, and then what the app
 * knows by itself, which nobody types: whom they owe an answer, the prices they gave and the
 * orders they have. Only what this reader may see is in `view`.
 */
export function SupplierScreen({
  view: { supplier, usualDays, prices, orders },
  waiting,
  today,
}: {
  view: SupplierPage;
  waiting: WaitingAsk[];
  /** The day in the org's timezone, resolved at the page (ADR-0010). */
  today: string;
}) {
  const t = useTranslations("suppliers");
  const edit = `/suppliers/${supplier.id}/edit`;

  return (
    <Screen
      flush
      top={{
        kind: "back",
        href: "/suppliers",
        label: t("title"),
        here: supplier.name,
        tools: (
          <>
            <PanelLink
              href={edit}
              className="rounded-control inline-flex h-11 min-w-11 items-center justify-center px-2 font-medium lg:hidden"
            >
              {t("edit")}
            </PanelLink>
            <SupplierMenu supplier={supplier} />
          </>
        ),
      }}
    >
      <div className="pb-4">
        <div className="flex flex-col gap-4 px-4 pt-5 pb-5 wrap-anywhere lg:pr-5 lg:pl-12">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="type-display">{supplier.name}</h1>
              {supplier.otherName === "" ? null : <p>{supplier.otherName}</p>}
              <p className="text-muted-foreground">
                {supplier.sells}
                {supplier.sells !== "" && supplier.country !== "" ? (
                  <span className="max-lg:hidden"> · </span>
                ) : null}
                <span className="max-lg:block">{supplier.country}</span>
              </p>
            </div>
            <Button
              variant="outline"
              nativeButton={false}
              render={<PanelLink href={edit} />}
              className="max-lg:hidden"
            >
              {t("edit")}
            </Button>
          </div>
          <Reaching
            reach={supplier}
            contact={
              supplier.contactPerson === "" ? null : (
                <Said name={t("contact")}>{supplier.contactPerson}</Said>
              )
            }
          >
            {usualDays === null ? null : (
              <Said name={t("usually")}>{t("usuallyIn", { days: usualDays })}</Said>
            )}
          </Reaching>
          {supplier.goodToKnow === "" ? null : (
            <dl className="max-w-[48rem]">
              <Said name={t("goodToKnow")}>{supplier.goodToKnow}</Said>
            </dl>
          )}
        </div>
        <WaitingAsks waiting={waiting} today={today} isOfOne />
        <Prices prices={prices} today={today} />
        <Orders orders={orders} today={today} />
      </div>
    </Screen>
  );
}

/** The prices and the orders under them stand in the same columns. */
const columns =
  "lg:grid-cols-[minmax(0,1fr)_6.5rem_4.5rem_4rem_5.5rem_4rem_7rem] lg:gap-x-3 xl:grid-cols-[minmax(0,1fr)_7.5rem_5.5rem_5rem_6.5rem_5rem_8.5rem] xl:gap-x-4";

function Prices({ prices, today }: { prices: SupplierPage["prices"]; today: string }) {
  const t = useTranslations("suppliers");
  const name = useTranslations("myWork");
  const quotes = useTranslations("quotes");
  const say = useFullDay();
  const near = useDay(today);
  const price = usePrice();

  if (prices.length === 0) return null;

  return (
    <Rows id="prices" title={t("prices")} count={prices.length}>
      <div aria-hidden className={cn(heads, columns)}>
        <span>{t("item")}</span>
        <span className="text-right">{t("price")}</span>
        <span />
        <span>{t("delivery")}</span>
        <span>{t("date")}</span>
        <span>{t("request")}</span>
      </div>
      <ul>
        {prices.map(({ id, item, amount, currency, unit, leadTimeDays, on, tenderId, reference, standing }) => {
          const per = quotes("perUnit", { unit });
          const delivery = leadTimeDays === null ? null : quotes("days", { count: leadTimeDays });
          const isOver = standing === "not_chosen";

          return (
            <li key={id} className={cn(row, underHeads, line, columns)}>
              <span className="min-w-0 font-medium">{item}</span>
              <span className="text-right tabular-nums">
                <span className="max-lg:whitespace-nowrap">{price(amount, currency)}</span>{" "}
                <span className="text-muted-foreground text-[13px] lg:hidden">{per}</span>
              </span>
              <span className="text-muted-foreground max-lg:hidden">{per}</span>
              <span className="max-lg:hidden">{delivery}</span>
              <time dateTime={on} className="max-lg:hidden">
                {say(on)}
              </time>
              <span className="max-lg:text-muted-foreground min-w-0 max-lg:text-[13px]">
                <Link
                  href={`/tenders/${tenderId}`}
                  prefetch={false}
                  aria-label={name("rowName", { product: item, reference })}
                  className={opens}
                >
                  {reference}
                </Link>
                <span className="lg:hidden">
                  {" "}
                  · {near(on)}
                  {delivery === null ? null : ` · ${delivery}`}
                </span>
              </span>
              <span
                className={cn(
                  "text-right max-lg:text-[13px]",
                  isOver ? "text-muted-foreground" : "max-lg:text-muted-foreground",
                )}
              >
                {standing === null ? null : t(`standing.${standing}`)}
              </span>
            </li>
          );
        })}
      </ul>
    </Rows>
  );
}

function Orders({ orders, today }: { orders: SupplierPage["orders"]; today: string }) {
  const t = useTranslations("suppliers");
  const name = useTranslations("myWork");
  const draft = useTranslations("quotation")("draft");
  const say = useFullDay();
  const near = useDay(today);

  if (orders.length === 0) return null;

  return (
    <Rows id="orders" title={t("orders")} count={orders.length}>
      <ul>
        {orders.map(({ id, number, on, deliverBy, isSent, tenderId, reference, isOwner, total, currency }) => (
          <li key={id} className={cn(row, line, columns)}>
            <span className="min-w-0 font-medium lg:font-normal">
              {isOwner ? (
                <Link href={`/tenders/${tenderId}/order?of=${id}`} prefetch={false} className={opens}>
                  {number}
                </Link>
              ) : (
                number
              )}
            </span>
            <span className="text-right tabular-nums">
              {total === null ? null : `${currency} ${groupedMoney(total)}`}
            </span>
            <time dateTime={on} className="col-start-5 max-lg:hidden">
              {say(on)}
            </time>
            <span className="max-lg:text-muted-foreground min-w-0 max-lg:text-[13px]">
              <Link
                href={`/tenders/${tenderId}`}
                prefetch={false}
                aria-label={name("rowName", { product: number, reference })}
                className={cn(opens, isOwner && "max-lg:hidden")}
              >
                {reference}
              </Link>
              {/* The row of a phone leads to one place: the order, where there is one to open. */}
              {isOwner ? <span className="lg:hidden">{reference}</span> : null}
              <span className="lg:hidden"> · {near(on)}</span>
            </span>
            <span className="max-lg:text-muted-foreground text-right max-lg:text-[13px]">
              {!isSent ? draft : deliverBy === null ? t("sent") : t("sentDeliverBy", { day: near(deliverBy) })}
            </span>
          </li>
        ))}
      </ul>
    </Rows>
  );
}

const line = "grid-cols-[minmax(0,1fr)_fit-content(55%)] gap-y-0.5 max-lg:items-baseline";
/** Underlined on a computer. On a phone the whole row is pressed. */
const opens =
  "lg:decoration-hairline lg:hover:decoration-current lg:underline lg:underline-offset-4 max-lg:after:absolute max-lg:after:inset-0";
