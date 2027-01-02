import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { PanelLink } from "@/components/panel/panel-link";
import { AskForEveryItem, GoToItem } from "@/components/request/opened";
import { RecordSubmissionButton } from "@/components/tenders/outcome-controls";
import { lacks, orderFrom, PriceFor, suppliersIn } from "@/components/request/request-orders";
import { together, type Names } from "@/components/tenders/request-step";
import { Button, buttonVariants } from "@/components/ui/button";
import { useDay } from "@/components/use-day";
import { todayIn } from "@/lib/calendar-date";
import type { RequestOrders } from "@/lib/orders/current";
import type { CurrentQuotation } from "@/lib/quotation/current";
import type { NextStep } from "@/lib/tenders/next-step";
import type { RequestItem } from "@/lib/tenders/request-items";

/**
 * **The one next step for the whole client request**: a short sentence, and the page's only
 * filled button where the step can be done here (ADR-0045).
 *
 * It says what the list says of the same request, from the same rule (`lib/tenders/next-step`),
 * and adds which items it is about.
 */
export function RequestNextStep({
  tenderId,
  step,
  items,
  names,
  quotation,
  orders,
  today,
  timezone,
}: {
  tenderId: string;
  step: NextStep;
  items: RequestItem[];
  names: Names;
  /** The one to go back to. Its Owner's, and null for everybody else. */
  quotation: CurrentQuotation | null;
  /** What is still to be ordered. As above. */
  orders: RequestOrders | null;
  today: string;
  timezone: string;
}) {
  const t = useTranslations("tenders.request");
  const list = useTranslations("tenders");
  const paper = useTranslations("quotation");
  const order = useTranslations("purchaseOrder");
  const toOrder = step.kind === "result" ? (orders?.toOrder ?? []) : [];
  // Won, and not to be ordered before it has a price again.
  const priceless =
    step.kind === "result" ? items.filter(({ id }) => orders?.withoutPrice.includes(id)) : [];
  const say = useDay(today);
  const quotationPage = `/tenders/${tenderId}/quotation`;
  const { sentence, quiet, action } = says();
  // The step is the whole request's, and a colleague's answer moves it on. What the reader
  // still owes themselves does not go with it, and is on their My work until they answer.
  const asked = step.kind === "add" ? step.items : [];
  const owed = items.filter((item) => item.isOwed && !asked.includes(item.id));

  return (
    <section aria-labelledby="next-step" className="mt-5 lg:mt-4">
      <h2 id="next-step" className="text-ink-faint text-[13px] leading-5 lg:text-xs lg:leading-4">
        {step.kind === "result" && toOrder.length + priceless.length === 0 ? t("result") : list("columns.next")}
      </h2>
      <div className="mt-0.5 flex flex-col items-start gap-x-3 gap-y-3 lg:mt-1 lg:flex-row lg:flex-wrap lg:items-center lg:gap-y-1">
        <p className="min-w-0 text-sm font-medium break-words">{sentence}</p>
        {action ? <div className="flex flex-wrap items-start gap-2">{action}</div> : null}
      </div>
      {quiet ? <p className="field-label mt-1">{quiet}</p> : null}
      {quotation === null ? null : (
        <p className="mt-2 text-sm lg:mt-1">
          <Link
            href={quotationPage}
            prefetch={false}
            className="text-signal-ink inline-flex min-h-11 items-center hover:underline lg:min-h-7"
          >
            {paper("title")} {quotation.number}
          </Link>{" "}
          <span className="text-muted-foreground">
            {quotation.sentAt === null
              ? paper("draft")
              : paper("sentOn", {
                  date: say(todayIn(timezone, new Date(quotation.sentAt))),
                })}
          </span>
        </p>
      )}
      {owed.length === 0 ? null : (
        <div className="mt-3 flex flex-col items-start gap-x-3 gap-y-2 lg:mt-1.5 lg:flex-row lg:flex-wrap lg:items-center">
          <p className="text-muted-foreground min-w-0 text-sm break-words">
            {t("step.add", which(owed.map(({ id }) => id), "itemsFirst"))}
          </p>
          <Button
            variant="outline"
            nativeButton={false}
            aria-label={t("key.addFor", { number: owed[0].number })}
            render={<PanelLink href={quotePage(owed[0].id)} />}
          >
            {list("sourcing.source")}
          </Button>
        </div>
      )}
      {/* The button leads to the first of them only, and the rows say what the team has. */}
      {owed.length < 2 ? null : (
        <details className="group/owed text-sm lg:mt-1">
          <summary className="text-muted-foreground flex min-h-11 w-fit cursor-default list-none items-center gap-2 lg:min-h-7 lg:text-xs [&::-webkit-details-marker]:hidden">
            <ChevronDown
              aria-hidden
              className="text-icon size-4 shrink-0 -rotate-90 group-open/owed:rotate-0"
            />
            {t("owed")}
          </summary>
          <ul className="pl-6">
            {owed.map(({ id, number, productName }) => (
              <li key={id}>
                <PanelLink
                  href={quotePage(id)}
                  className="text-signal-ink flex min-h-11 w-fit max-w-full min-w-11 items-center py-1 hover:underline lg:min-h-7"
                >
                  <span className="min-w-0 wrap-anywhere">
                    {t("itemOption", { number, name: productName })}
                  </span>
                </PanelLink>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );

  function says(): { sentence: string; quiet?: string; action?: ReactNode } {
    switch (step.kind) {
      case "ask":
        return names.size > 1
          ? {
              sentence: t("step.ask", which(step.items)),
              action: askPeople(step, list("step.ask")),
            }
          : {
              sentence: t("step.askSelf", which(step.items, "itemsFirst")),
              action: askPeople(step, list("step.askSelf")),
            };
      case "add":
        return {
          sentence: t("step.add", which(step.items, "itemsFirst")),
          action: addPrice(step.items[0]),
        };
      case "ask_again":
        return {
          sentence: t("step.askAgain", {
            ...which(step.items),
            people: together(list, step.people, names),
          }),
          quiet: t("step.noMoreReminders"),
        };
      case "wait":
        return {
          sentence: t("step.wait", {
            ...which(step.items),
            people: together(list, step.people, names),
          }),
        };
      case "choose":
        return {
          sentence: t("step.choose", which(step.items)),
          action: go(step.items[0], t("key.choose")),
        };
      case "all_ruled_out":
        return {
          sentence: t("step.allRuledOut", which(step.items)),
          action: addPrice(step.items[0]),
        };
      case "no_supplier":
        return { sentence: t("step.noSupplier", which(step.items)) };
      case "answered_unpriced":
        return {
          sentence: t("step.answeredUnpriced", which(step.items, "itemsFirst")),
          action: addPrice(step.items[0]),
        };
      case "price_sheet":
        return step.unsold.length > 0
          ? {
              sentence: t("step.unsold", which(step.unsold)),
              action: go(step.unsold[0], t("key.sell")),
            }
          : {
              sentence: t("step.priceSheet"),
              action: (
                <>
                  <Link href={quotationPage} prefetch={false} className={buttonVariants()}>
                    {paper("make")}
                  </Link>
                  <RecordSubmissionButton tenderId={tenderId} variant="outline" />
                </>
              ),
            };
      case "chosen":
        return {
          sentence: t("step.chosen"),
          action: <RecordSubmissionButton tenderId={tenderId} />,
        };
      // Marking it as sent stays in the page's "···", and is not what anybody is told to do.
      case "unread":
        return { sentence: t("step.unread") };
      case "client":
        return {
          sentence: t("step.client", { count: step.items.length }),
          action: go(step.items[0], t("key.answer", { count: step.items.length })),
        };
      case "result":
        if (toOrder.length > 0) {
          return {
            sentence: t("step.order", {
              count: toOrder.flatMap(({ items }) => items).length,
              suppliers: suppliersIn({ toOrder }),
            }),
            action: (
              <Link
                href={`/tenders/${tenderId}/order?item=${toOrder[0].items[0]}`}
                prefetch={false}
                className={buttonVariants()}
              >
                {orderFrom(order, toOrder[0], toOrder)}
              </Link>
            ),
          };
        }
        if (priceless.length > 0) {
          const [first] = priceless;
          const why = lacks(first);
          const alike = priceless.filter((one) => lacks(one) === why).map(({ id }) => id);

          return {
            sentence: t(
              `step.${why}`,
              which(alike, why === "answeredUnpriced" ? "itemsFirst" : "items"),
            ),
            action: <PriceFor tenderId={tenderId} item={first} />,
          };
        }

        return {
          sentence:
            step.won > 0
              ? t("step.won", { won: step.won, offered: step.offered })
              : list(`outcome.explain.${step.outcome}`),
        };
      case "owner":
        return { sentence: t("step.nothing") };
    }
  }

  function quotePage(id: string) {
    return `/tenders/${tenderId}/items/${id}/quote`;
  }

  function item(id: string) {
    return items.find((one) => one.id === id);
  }

  /** The items by the number the page gives them, up to three; beyond that, how many. */
  function which(ids: string[], form: "items" | "itemsFirst" = "items") {
    const [a, b, c] = ids.map((id) => item(id)?.number ?? 0).sort((one, other) => one - other);
    const numbers =
      ids.length === 1
        ? String(a)
        : ids.length === 2
          ? t("numbers.two", { a, b })
          : ids.length === 3
            ? t("numbers.three", { a, b, c })
            : "";

    return { items: t(form, { count: ids.length, numbers }), count: ids.length };
  }

  function go(id: string, words: string) {
    return (
      <GoToItem tenderId={tenderId} itemId={id}>
        {words}
      </GoToItem>
    );
  }

  /** The box of the one Item, or the box for all of them where more than one has no price. */
  function askPeople({ items: [id], several }: Extract<NextStep, { kind: "ask" }>, words: string) {
    return several ? (
      <AskForEveryItem tenderId={tenderId}>{words}</AskForEveryItem>
    ) : (
      <GoToItem tenderId={tenderId} itemId={id} what="people">
        {words}
      </GoToItem>
    );
  }

  function addPrice(id: string) {
    return (
      <Button
        nativeButton={false}
        render={<PanelLink href={quotePage(id)} />}
      >
        {list("sourcing.source")}
      </Button>
    );
  }
}
