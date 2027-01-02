"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { deleteDraftOrderAction, saveOrderAction, sendOrderAction } from "@/app/actions/orders";
import {
  CompanyMissing,
  Fact,
  Field,
  inset,
  Press,
  SignBox,
} from "@/components/papers/form-parts";
import { PaperPage } from "@/components/papers/paper-page";
import { useKept } from "@/components/papers/use-kept";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useDay } from "@/components/use-day";
import { parseQuantity } from "@/lib/item-list/lines";
import type { OrderView } from "@/lib/orders/load";
import { namesTheClient, orderFigures, orderPaper, parseOrderPrice } from "@/lib/orders/paper";
import type { OrderProblem } from "@/lib/orders/save";
import { keptOrder } from "@/lib/orders/terms";
import { groupedMoney, vatChoices, type VatChoice } from "@/lib/papers/figures";
import { priceText, quantityText } from "@/lib/papers/paper";

import { OrderSupplier } from "./order-supplier";

/**
 * **A Purchase Order, and beside it the page the supplier gets**, made as the quotation is: both
 * are drawn from what is typed here and from the same figures.
 *
 * The form is its Owner's and the page is not, so the client's name in the words for the
 * supplier is said next to them.
 */
export function OrderForm({ view, today }: { view: OrderView; today: string }) {
  const t = useTranslations("purchaseOrder");
  const words = useTranslations("quotation");
  const say = useDay(today);
  const { tender, order, says, currency, pictures } = view;
  const sent = order !== null && order.sentOn !== null;
  const [typed, setTyped] = useState(begunWith(view));
  // Off every time the page is opened, and never kept. It is for the pictures that were there:
  // with others in their place it is to be ticked again.
  const [signsWith, setSignsWith] = useState<string | null>(null);
  const signs = signsWith === view.signMark;
  const [seen, setSeen] = useState(false);
  // Open from the start where the warning in it has to be read, or the draft is to be deleted,
  // and then as the person has it.
  const [hasMore, setHasMore] = useState(
    () => !view.stands || namesTheClient(view.terms.deliveryPlace, view.clientNames),
  );
  const [stood, setStood] = useState(view.stands);

  if (stood !== view.stands) {
    setStood(view.stands);
    if (!view.stands) setHasMore(true);
  }

  const [isPending, startTransition] = useTransition();
  /** What every save is for, and what the page shows it to be made from. */
  const request = { tenderId: tender.id, shown: view.mark, source: view.source };
  const madeFrom = offerOf(view);
  const filledIn = useRef(madeFrom);
  const { problem, keep, keepIfChanged, discard, send: sendIt } = useKept<typeof typed, OrderProblem>({
    view,
    draft: order,
    isSent: sent,
    begun: begunWith(view),
    // From another supplier by now, or for another price or quantity: what was typed was not for that.
    refilled() {
      const before = filledIn.current;

      filledIn.current = madeFrom;

      return order !== null || before === madeFrom ? null : begunWith(view);
    },
    typed,
    asKept: keptOrder,
    save: (draft, terms) => saveOrderAction({ ...request, draft, typed: terms }),
    onShow(terms) {
      setTyped(terms);
      if (namesTheClient(terms.deliveryPlace, view.clientNames)) setHasMore(true);
      // It was ticked for the order that stood there.
      setSignsWith(null);
    },
  });

  const lines = view.lines.map((line, index) => {
    // Another page can have more of them, and the boxes follow it.
    const { quantity, unitPrice } = typed.lines[index] ?? boxesOf(line);

    return {
      ...line,
      typed: { quantity, unitPrice },
      quantity: parseQuantity(quantity),
      unitPrice: parseOrderPrice(unitPrice),
    };
  });
  const ordered = lines.flatMap(({ quantity, unitPrice, ...line }) =>
    quantity === null || unitPrice === null ? [] : [{ ...line, quantity, unitPrice }],
  );
  const right = ordered.length === lines.length;
  const figures = right ? orderFigures(ordered, { vat: typed.vat, vatRate: view.vatRate }) : null;
  const paper = right
    ? orderPaper(says, ordered, typed, {
        number: order?.number ?? null,
        date: view.date,
        currency,
        vatRate: view.vatRate,
      })
    : null;
  const blocked = !right || !view.stands || isPending;
  const named = (text: string) => !sent && namesTheClient(text, view.clientNames);
  const placeNamed = named(typed.deliveryPlace);

  const change = (over: Partial<typeof typed>) => setTyped({ ...typed, ...over });
  const changeLine = (at: number, over: { quantity?: string; unitPrice?: string }) =>
    change({
      lines: typed.lines.map((line, index) => (index === at ? { ...line, ...over } : line)),
    });
  /** In line with the words in the boxes, where there are boxes. */
  const level = sent ? "" : "@lg:pt-1.5";
  const keepWhenLeft = () => {
    if (right && !sent) keepIfChanged();
  };

  function download() {
    startTransition(async () => {
      const of = sent ? order : await keep();

      if (of === null) return;

      const query = new URLSearchParams({
        shown: view.mark,
        version: String(of.version),
        ...(signs ? { sign: view.signMark } : {}),
      });

      // An attachment, so the page stays where it is.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/tenders/${tender.id}/order/${of.id}?${query}`);
      // The tick was for this one file.
      setSignsWith(null);
    });
  }

  function send() {
    startTransition(async () => {
      await sendIt((draft) => sendOrderAction({ ...request, draft, typed }));
    });
  }

  return (
    <div className="lg:grid lg:min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]">
      <div className="flex min-w-0 flex-col gap-5 py-4 wrap-anywhere lg:py-5">
        <div className={inset}>
          <header>
            <h1 className="type-display">{t("title")}</h1>
            <p className="text-muted-foreground">
              {t("about", { supplier: view.supplierName, count: lines.length })}
            </p>
            {sent ? (
              <p className="text-muted-foreground mt-2" role="status">
                {t("kept")}
              </p>
            ) : null}
            {view.stands ? null : (
              <p role="alert" className="text-destructive mt-2 text-sm">
                {t("problem.out_of_date")}
              </p>
            )}
          </header>

          <dl className="grid gap-x-10 gap-y-1 lg:flex">
            <Fact label={words("number")}>{order?.number ?? words("numberLater")}</Fact>
            <Fact label={words("date")}>{say(view.date)}</Fact>
            <Fact label={t("buyer")}>{says.buyer}</Fact>
            <Fact label={t("status")}>
              {sent ? t("sentOn", { date: say(order.sentOn!) }) : words("draft")}
            </Fact>
          </dl>

          <OrderSupplier named={says.supplier} supplier={view.supplier} />

          {sent ? null : <CompanyMissing company={says.company} mayFill={view.mayStamp} />}
        </div>
        <section aria-labelledby="order-items" onBlur={keepWhenLeft}>
          <div className="bg-band flex min-h-11 items-center px-4 lg:min-h-8 lg:px-12">
            <h2 id="order-items" className="font-medium">
              {words("items")}{" "}
              <span className="text-muted-foreground ml-2 font-normal">{currency}</span>
            </h2>
          </div>
          <div className="@container px-4 lg:px-12">
            <div
              aria-hidden
              className={`text-ink-faint hidden gap-x-3 pt-2 text-xs @lg:grid ${columns}`}
            >
              <span>{words("item")}</span>
              <span className="w-18 text-right">{words("quantity")}</span>
              <span className="text-right">{words("priceEach")}</span>
              <span className="text-right">{words("amount")}</span>
            </div>
            <ol>
              {lines.map((line, index) => {
                const changed = line.unitPrice !== null && line.unitPrice !== line.offered;
                const offered = `offered-${index}`;
                const wrong =
                  line.quantity === null
                    ? "invalid_quantity"
                    : line.unitPrice === null
                      ? "invalid_price"
                      : null;
                const amount =
                  line.quantity === null || line.unitPrice === null
                    ? "–"
                    : groupedMoney(
                        orderFigures([{ quantity: line.quantity, unitPrice: line.unitPrice }], {
                          vat: "none",
                          vatRate: 0,
                        }).total,
                      );

                return (
                  <li
                    key={index}
                    className={`border-hairline-soft grid grid-cols-2 gap-x-4 gap-y-2 border-b py-3 @lg:items-start @lg:gap-x-3 @lg:py-2 ${columns}`}
                  >
                    <div className="col-span-2 flex justify-between gap-3 @lg:contents">
                      <div className={`min-w-0 ${level}`}>
                        <p className="font-medium">
                          {index + 1}. {line.name}
                        </p>
                        {line.asked === null || sent ? null : (
                          <p className="text-sm">
                            {t("otherUnit", {
                              unit: line.unit,
                              quantity: quantityText(line.asked.quantity),
                              asked: line.asked.unit,
                            })}
                          </p>
                        )}
                      </div>
                      <span className={`text-right tabular-nums @lg:order-last ${level}`}>
                        {amount}
                      </span>
                    </div>
                    {sent ? (
                      <>
                        <p className="tabular-nums @lg:flex @lg:gap-2">
                          <span className="@lg:w-18 @lg:text-right">{line.typed.quantity}</span>{" "}
                          <span>{line.unit}</span>
                        </p>
                        <p className="text-right tabular-nums">{line.typed.unitPrice}</p>
                      </>
                    ) : (
                      <>
                        <div className="flex min-w-0 flex-col gap-1.5 @lg:flex-row @lg:items-center @lg:gap-2">
                          <Label htmlFor={`quantity-${index}`} className="@lg:sr-only">
                            {t("quantityIn", { unit: line.unit })}
                          </Label>
                          <Input
                            id={`quantity-${index}`}
                            inputMode="decimal"
                            autoComplete="off"
                            className="text-right tabular-nums @lg:w-18 @lg:shrink-0"
                            value={line.typed.quantity}
                            aria-invalid={line.quantity === null}
                            aria-describedby={wrong === null ? undefined : `wrong-${index}`}
                            onChange={(event) =>
                              changeLine(index, { quantity: event.target.value })
                            }
                          />
                          <span aria-hidden className="hidden min-w-0 @lg:block">
                            {line.unit}
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-col gap-1.5">
                          <Label htmlFor={`price-${index}`} className="@lg:sr-only">
                            {words("priceEach")}
                          </Label>
                          <Input
                            id={`price-${index}`}
                            inputMode="decimal"
                            autoComplete="off"
                            className="text-right tabular-nums"
                            value={line.typed.unitPrice}
                            aria-invalid={line.unitPrice === null}
                            aria-describedby={
                              wrong !== null ? `wrong-${index}` : changed ? offered : undefined
                            }
                            onChange={(event) =>
                              changeLine(index, { unitPrice: event.target.value })
                            }
                          />
                        </div>
                      </>
                    )}
                    {changed ? (
                      <p
                        id={offered}
                        className="text-muted-foreground col-span-2 text-right text-sm tabular-nums @lg:order-last @lg:col-span-3"
                      >
                        {t("theyOffered", { price: priceText(line.offered) })}
                      </p>
                    ) : null}
                    {wrong === null ? null : (
                      <p
                        id={`wrong-${index}`}
                        role="alert"
                        className="text-destructive col-span-full text-right text-xs @lg:order-last"
                      >
                        {t(`problem.${wrong}`)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
            <p className="text-muted-foreground mt-3">{t("leftOff")}</p>
          </div>
        </section>
        <div className={inset}>
          {sent ? (
            <dl className="grid gap-y-1">
              {typed.deliverBy === "" ? null : (
                <Fact label={t("deliverBy")}>{say(typed.deliverBy)}</Fact>
              )}
              {typed.supplierReference === "" ? null : (
                <Fact label={t("supplierReference")}>{typed.supplierReference}</Fact>
              )}
              {typed.deliveryPlace === "" ? null : (
                <Fact label={t("deliveryPlace")}>
                  <span className="whitespace-pre-line">{typed.deliveryPlace}</span>
                </Fact>
              )}
              {typed.note === "" ? null : (
                <Fact label={t("note")}>
                  <span className="whitespace-pre-line">{typed.note}</span>
                </Fact>
              )}
              <Fact label={words("vat")}>{words(`vatIs.${typed.vat}`)}</Fact>
            </dl>
          ) : (
            <div onBlur={keepWhenLeft} className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-4">
                <Field id="deliver-by" label={t("deliverBy")}>
                  <Input
                    id="deliver-by"
                    type="date"
                    value={typed.deliverBy}
                    onChange={(event) => change({ deliverBy: event.target.value })}
                  />
                </Field>
                <Field id="supplier-reference" label={t("supplierReference")}>
                  <Input
                    id="supplier-reference"
                    autoComplete="off"
                    maxLength={200}
                    value={typed.supplierReference}
                    onChange={(event) => change({ supplierReference: event.target.value })}
                  />
                  <NamesTheClient when={named(typed.supplierReference)} />
                </Field>
              </div>
              <Field id="note" label={t("note")}>
                <Textarea
                  id="note"
                  maxLength={2000}
                  value={typed.note}
                  onChange={(event) => change({ note: event.target.value })}
                />
                <NamesTheClient when={named(typed.note)} />
              </Field>
              <details
                className="group/more"
                open={hasMore}
                onToggle={(event) => setHasMore(event.currentTarget.open)}
              >
                <summary className="flex min-h-11 w-fit cursor-default list-none items-center gap-2 lg:min-h-7 [&::-webkit-details-marker]:hidden">
                  <ChevronDown
                    aria-hidden
                    className="text-icon size-4 shrink-0 -rotate-90 group-open/more:rotate-0"
                  />
                  <span className="shrink-0 font-medium">{words("more")}</span>
                  <span className="text-muted-foreground">
                    {typed.deliveryPlace.trim() === ""
                      ? words(`vatIs.${typed.vat}`)
                      : `${t("deliverTo", { place: typed.deliveryPlace.trim().split("\n")[0] })} · ${words(`vatIs.${typed.vat}`)}`}
                  </span>
                </summary>
                <div className="mt-1 flex flex-col gap-4 pl-6">
                  <Field id="delivery-place" label={t("deliveryPlace")}>
                    <Textarea
                      id="delivery-place"
                      maxLength={500}
                      value={typed.deliveryPlace}
                      onChange={(event) => change({ deliveryPlace: event.target.value })}
                    />
                    <NamesTheClient when={placeNamed} />
                  </Field>
                  <Field id="vat" label={words("vat")}>
                    <NativeSelect
                      id="vat"
                      value={typed.vat}
                      onChange={(event) => change({ vat: event.target.value as VatChoice })}
                      className="lg:max-w-60"
                    >
                      {vatChoices
                        .filter((choice) => choice !== "none" || currency !== "THB")
                        .map((choice) => (
                          <option key={choice} value={choice}>
                            {words(`vatIs.${choice}`)}
                          </option>
                        ))}
                    </NativeSelect>
                  </Field>
                  {order === null ? null : (
                    <Press
                      action={() =>
                        discard((draft) => deleteDraftOrderAction({ tenderId: tender.id, draft }))
                      }
                      help={words("deleteHelp")}
                      working={words("deleting")}
                      explain={(error) => t(`problem.${error}`)}
                      variant="destructive"
                    >
                      {words("delete")}
                    </Press>
                  )}
                </div>
              </details>
            </div>
          )}

          <SignBox
            pictures={pictures}
            checked={signs}
            onChange={(checked) => setSignsWith(checked ? view.signMark : null)}
          />

          <div className="border-hairline-soft flex flex-col gap-3 border-t pt-4 lg:flex-row lg:items-center lg:justify-between">
            <p className="flex justify-between gap-3 lg:block">
              {words(typed.vat === "none" ? "total" : "totalWithVat")}{" "}
              <b className="font-semibold tabular-nums">
                {figures ? `${currency} ${groupedMoney(figures.total)}` : "–"}
              </b>
            </p>
            <div className="grid grid-cols-2 gap-2 lg:flex">
              <Button
                className="col-span-2"
                focusableWhenDisabled
                disabled={blocked}
                onClick={download}
              >
                {words("download")}
              </Button>
              <Button
                variant="outline"
                className="lg:hidden"
                aria-expanded={seen}
                onClick={() => setSeen(!seen)}
              >
                {words(seen ? "hide" : "see")}
              </Button>
              {sent ? null : (
                <Button
                  variant="outline"
                  focusableWhenDisabled
                  disabled={blocked}
                  onClick={send}
                >
                  {isPending ? words("sending") : t("send")}
                </Button>
              )}
            </div>
          </div>
          {problem === null ? null : (
            <p role="alert" className="text-destructive text-sm">
              {t(`problem.${problem}`)}
            </p>
          )}
        </div>
      </div>

      <section
        aria-labelledby="order-page"
        className={`bg-band border-hairline-soft min-w-0 px-4 py-4 lg:block lg:border-l lg:px-8 lg:py-5 ${seen ? "" : "hidden"}`}
      >
        <h2 id="order-page" className="text-muted-foreground mb-3">
          {t("page")}
        </h2>
        {paper === null ? null : (
          <PaperPage
            paper={paper}
            pictures={signs ? pictures : { ...pictures, signature: null, stamp: null }}
            label={t("page")}
          />
        )}
      </section>
    </div>
  );
}

const boxesOf = ({ itemId, quantity, unitPrice }: OrderView["lines"][number]) => ({
  itemId,
  quantity: quantity === null ? "" : quantityText(quantity),
  unitPrice: priceText(unitPrice),
});

/** What the boxes begin with. */
const begunWith = ({ terms, lines }: OrderView) => ({ ...terms, lines: lines.map(boxesOf) });

/** Whose prices an unsaved order is made from, what they are, and what the client asked for. */
const offerOf = ({ supplier, currency, source, lines }: OrderView) =>
  JSON.stringify([
    supplier?.id,
    currency,
    source,
    lines.map(({ itemId, name, unit, offered }) => [itemId, name, unit, offered]),
  ]);

/** By the room the form has and not the screen, because the page stands beside it. */
const columns = "@lg:grid-cols-[minmax(0,1fr)_8.5rem_7rem_6rem]";

/** A warning and no lock: a name can be there on purpose. */
function NamesTheClient({ when }: { when: boolean }) {
  const t = useTranslations("purchaseOrder");

  return when ? (
    <p role="status" className="text-alarm-ink text-sm">
      {t("namesTheClient")}
    </p>
  ) : null;
}
