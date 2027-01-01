"use client";

import { useFormatter, useTranslations } from "next-intl";
import { memo, useId, useLayoutEffect, useRef, useState } from "react";

import { Margin } from "@/components/comparison/item-pricing";
import { useMoney, usePrice } from "@/components/request/amount";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useIsLive } from "@/components/ui/use-is-live";
import { useDay } from "@/components/use-day";
import { isUncosted, marginOf, pricedItem, sheetTotals, type StoredPricing } from "@/lib/comparison/pricing";
import { sameUnit } from "@/lib/comparison/ranking";
import { priceSheet, type PriceSheet, type PriceSheetSource, type PriceSheetSummary } from "@/lib/price-sheet/price-sheet";
import type { Quote } from "@/lib/quotes/quotes";
import { isOffered } from "@/lib/tenders/outcome";

import { PriceSheetFoot } from "./price-sheet-step";
import { useFigures } from "./use-figures";

type Row = PriceSheetSource & StoredPricing & { id: string; number: number; hasPrices: boolean; chosen: Quote | null };
type Figures = ReturnType<typeof useFigures<Row>>;
type Head = Pick<PriceSheet, "reference" | "clientName" | "date" | "currency">;

// Use the space inside the frame. Opening the side menu must leave the numbers intact.
const line =
  "grid grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-hairline-soft px-4 py-3 " +
  "@min-[62rem]:grid-cols-[2fr_0.8fr_8rem_8.75rem_1.2fr_1.2fr_1.3fr_1.4fr] @min-[62rem]:py-1.5";
// On the tint the usual edge of a box is too faint, so the row draws its boxes with a darker one.
const tint =
  "focus-within:bg-hover hover:bg-hover focus-within:[--input:var(--ink-faint)] hover:[--input:var(--ink-faint)]";
const privateSide = "@min-[62rem]:border-l @min-[62rem]:border-hairline @min-[62rem]:pl-3";
const narrow = "@min-[62rem]:hidden field-label";
const figure = "flex min-w-0 items-center justify-between gap-2 text-right @min-[62rem]:justify-end";

export function PriceTable({
  tenderId, rows, head, summary,
}: {
  tenderId: string;
  rows: Row[];
  head: Head;
  summary: PriceSheetSummary | "unreadable";
}) {
  const t = useTranslations("priceSheet");
  const c = useTranslations("comparison");
  const money = useMoney();
  const format = useFormatter();
  const figures = useFigures(tenderId, rows);
  const { currency } = head;
  const totals = sheetTotals(rows);
  const labels = [t("file.name"), t("file.quantity"), c("label.selling"), c("label.landedCost"),
    c("label.marginPerUnit"), c("label.marginOnLine"), t("supplierPrice"), c("quote.supplier")];

  return (
    <div className="@container min-w-0 text-sm wrap-anywhere">
      <p className="type-quiet px-4 pb-3 @min-[62rem]:hidden">{t("privacy", { currency })}</p>
      {rows.some((row) => isOffered(row) && row.landedCostPerUnit !== null && !row.landedCostConfirmedAt)
        ? <p className="type-quiet px-4 pb-3 lg:px-12">{t("confirm")}</p> : null}
      <div role="table" aria-label={t("open")} className="tabular-nums">
        <div role="row" className={`${line} hidden font-medium @min-[62rem]:grid`}>
          <span role="columnheader" aria-colspan={3} className="col-span-3">{t("client")}</span>
          <span role="columnheader" aria-colspan={5} className={`col-span-5 ${privateSide}`}>{t("private")}</span>
        </div>
        <div role="row" className={`${line} field-label hidden @min-[62rem]:grid`}>
          {labels.map((label, i) => (
            <span role="columnheader" key={label} className={`${i === 3 ? privateSide : i === 7 ? "pl-3" : ""} ${i > 1 && i < 7 ? "text-right" : ""}`}>
              {label}{i > 1 && i < 6 ? `, ${currency}` : null}
            </span>
          ))}
        </div>
        {figures.visible.map((row) => (
          <Item key={row.id} row={row} figures={figures} head={head} />
        ))}
      </div>
      <div className="border-hairline-soft grid gap-4 border-t px-4 pt-4 lg:px-12">
        {figures.changed ? <p role="alert">{c("pricing.error.changed")}</p> : null}
        {totals.itemCount > 0 && summary !== "unreadable" ? (
          <>
            <div>
              <h2 className="type-subhead">{t("before", { currency })}</h2>
              <dl className="mt-2 grid gap-2 tabular-nums @min-[42rem]:grid-cols-3">
                <div>
                  <dt className="field-label">{c("totals.bidTotal")}</dt>
                  <dd>{money(totals.bidTotal, currency, 2)}</dd>
                </div>
                <div>
                  <dt className="field-label">{c("totals.landedCost")}</dt>
                  <dd>
                    {totals.landedCostProvisional
                      ? c("provisional")
                      : money(totals.landedCostTotal, currency, 2)}
                  </dd>
                </div>
                <div>
                  <dt className="field-label">{c("totals.margin")}</dt>
                  <dd className="[&_.whitespace-nowrap]:whitespace-normal">
                    <Margin
                      value={totals.marginTotal}
                      currency={currency}
                      provisional={totals.marginProvisional}
                    />
                  </dd>
                </div>
              </dl>
            </div>
            {rows.some((row) => isOffered(row) && row.landedCostPerUnit !== null && row.sellingPricePerUnit === null)
              ? <p className="type-quiet">{t("costLeavesOutUnpriced")}</p> : null}
            {rows.some((row) => isOffered(row) && row.chosen && row.chosen.currency !== currency)
              ? <p className="type-quiet">{c("derivedNote", { currency })}</p> : null}
          </>
        ) : null}
        <PriceSheetFoot
          tenderId={tenderId}
          summary={summary}
          blocked={figures.blocked}
          gross={(vatRate) => {
            const { gross } = priceSheet({ ...head, vatRate }, rows).totals;
            const [whole, cents] = gross.split(".");
            return `${currency} ${format.number(BigInt(whole))}.${cents}`;
          }}
        />
      </div>
    </div>
  );
}

const Item = memo(function Item({ row, figures, head }: { row: Row; figures: Figures; head: Head }) {
  const t = useTranslations("priceSheet");
  const c = useTranslations("comparison");
  const words = useTranslations("tenders.request.words");
  const missing = words(row.hasPrices ? "not_chosen" : "none");
  const sale = figures.field(row, "sellingPricePerUnit");
  const cost = figures.field(row, "landedCostPerUnit");
  const { currency } = head;
  const pricing = {
    ...pricedItem(row),
    landedCostConfirmed: row.landedCostConfirmedAt !== null || cost.text !== String(row.landedCostPerUnit ?? ""),
    sellingPricePerUnit: amount(sale.text),
    landedCostPerUnit: amount(cost.text),
  };
  const margin = marginOf(pricing);
  const provisional = margin?.provisional ?? isUncosted(pricing);
  const item = `${row.number}. ${row.productName}`;
  const quantity = `${row.quantity} ${row.unit}`;

  return (
    <div role="row" className={`${line} ${tint}`}>
      <div role="rowheader" className="font-medium">
        {item}
        <div className={narrow}>{quantity}
          {isOffered(row) ? <> · {row.chosen ? (
            <>{t("supplierPrice")} <SupplierPrice row={row} head={head} /> · {row.chosen.supplierName}</>
          ) : missing}</> : null}
        </div>
      </div>
      <span role="cell" className="hidden @min-[62rem]:block">{quantity}</span>
      {!isOffered(row) ? (
        <span role="cell" aria-colspan={6} className="type-quiet @min-[62rem]:col-span-6">
          {t(row.outcome === "no_bid" ? "no_bid" : "cancelled")}
        </span>
      ) : (
        <>
          <Box field={sale} item={item} currency={currency} cost={false} />
          <Box field={cost} item={item} currency={currency} cost
            supplierOnly={row.landedCostPerUnit !== null && !row.landedCostConfirmedAt} />
          {(["perUnit", "onLine"] as const).map((part) => (
            <div role="cell" key={part} className={`${figure} [&_.money]:text-sm [&_.whitespace-nowrap]:whitespace-normal`}>
              <span className={narrow}>{c(part === "perUnit" ? "label.marginPerUnit" : "label.marginOnLine")}</span>
              <Margin value={margin?.[part] ?? null} currency={currency} decimals={part === "perUnit" ? 4 : undefined} provisional={provisional} />
            </div>
          ))}
          <div role="cell" className="text-muted-foreground hidden text-right text-xs @min-[62rem]:block">
            {row.chosen ? <SupplierPrice row={row} head={head} /> : missing}
          </div>
          <span role="cell" className="text-muted-foreground hidden pl-3 text-xs @min-[62rem]:block">
            {row.chosen?.supplierName ?? "—"}
          </span>
          {pricing.sellingPricePerUnit === null || (margin && !provisional && margin.perUnit < 0) ? (
            <span role="cell" className="type-quiet @min-[62rem]:col-span-full">
              {t(pricing.sellingPricePerUnit === null ? "missing" : "loss")}
            </span>
          ) : null}
        </>
      )}
    </div>
  );
}, (before, after) => {
  // A digit typed on a long sheet redraws its own row alone.
  const { id } = before.row;
  return before.row === after.row && before.head === after.head &&
    before.figures.changed === after.figures.changed &&
    ["sellingPricePerUnit", "landedCostPerUnit"].every((name) =>
      before.figures.drafts[id + name] === after.figures.drafts[id + name]);
});

function amount(text: string) {
  return text.trim() && Number.isFinite(Number(text)) ? Number(text) : null;
}

function Box({ field, currency, item, cost, supplierOnly }: {
  field: ReturnType<Figures["field"]>;
  currency: string;
  item: string;
  cost: boolean;
  supplierOnly?: boolean;
}) {
  const c = useTranslations("comparison");
  const t = useTranslations("priceSheet");
  const id = useId();
  const live = useIsLive();
  const label = c(cost ? "pricing.landedCost" : "pricing.selling", { item, currency });
  const problem = field.problem;
  const format = useFormatter();
  const [focused, setFocused] = useState(false);
  const moving = useRef(false);
  const box = useRef<HTMLInputElement>(null);

  // Select after the grouped amount has turned back into the digits to edit.
  useLayoutEffect(() => {
    const input = box.current;
    if (focused && input) input.setSelectionRange(0, input.value.length);
  }, [focused]);
  const written = focused || field.dirty || !field.text ? field.text :
    format.number(Number(field.text), { minimumFractionDigits: 2, maximumFractionDigits: 4 });

  return (
    <div role="cell" className={cost ? privateSide : ""}>
      <div className={figure}>
        <span className={narrow}>{c(cost ? "label.landedCost" : "label.selling")}</span>
        <Input
          ref={box}
          name={cost ? "landedCostPerUnit" : "sellingPricePerUnit"}
          inputMode="decimal"
          autoComplete="off"
          aria-label={label}
          aria-describedby={id}
          aria-invalid={!!problem}
          readOnly={!live || field.saving}
          value={written}
          className={`max-w-40 shrink-0 scroll-my-20 px-2 text-right tabular-nums lg:px-1.5 lg:text-sm ${cost ? "rounded-none border-x-0 border-t-0 bg-transparent" : ""}`}
          onFocus={() => setFocused(true)}
          onChange={(event) => field.edit(event.target.value)}
          onBlur={() => {
            setFocused(false);
            if (!moving.current) void field.save(false);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !["Enter", "ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            const input = event.currentTarget;
            const boxes = input.closest('[role="table"]')!.querySelectorAll<HTMLInputElement>(`input[name="${input.name}"]`);
            const next = boxes[Array.from(boxes).indexOf(input) + (event.key === "ArrowUp" ? -1 : 1)];
            moving.current = event.key === "Enter";
            if (moving.current) void field.save(true);
            next?.focus();
            moving.current = false;
          }}
        />
      </div>
      <div id={id} className="text-right text-xs">
        {supplierOnly && field.newer === undefined ? (
          <div className="text-muted-foreground flex items-center justify-end gap-2">
            {t("supplierOnly")}
            <Button type="button" variant="outline" className="min-h-11 min-w-11 @min-[62rem]:hidden"
              aria-label={t("confirmFor", { item })} disabled={!live || field.saving}
              onClick={() => void field.save(true)}>
              {t("confirmCost")}
            </Button>
          </div>
        ) : null}
        {field.saving ? <span role="status">{c("pricing.saving")}</span> : null}
        {field.newer !== undefined ? (
          <div className="flex flex-wrap items-center justify-end gap-x-2">
            {field.newer === "" ? t("nowEmpty") : t("nowSaved", { currency, amount: field.newer })}
            {/* A phone's number keypad has no Enter. */}
            <Button type="button" variant="ghost" className="min-h-11 @min-[62rem]:hidden"
              aria-label={`${t("saveMine")}: ${label}`} disabled={!live}
              onClick={() => void field.save(true)}>
              {t("saveMine")}
            </Button>
          </div>
        ) : null}
        {problem ? <span role="alert" className="text-destructive block">
          {problem === "lost" ? t("lost") : c(`pricing.error.${problem}`, { currency })}
        </span> : null}
      </div>
    </div>
  );
}

function SupplierPrice({ row: { chosen, unit }, head }: { row: Row; head: Head }) {
  const price = usePrice();
  const format = useFormatter();
  const say = useDay(head.date);
  const words = useTranslations("quotes");
  const t = useTranslations("tenders.request.price");

  if (!chosen) return "—";

  return (
    <>
      {price(chosen.unitPrice, chosen.currency)}
      {sameUnit(chosen.quotedUnit, unit) ? null : ` ${words("perUnit", { unit: chosen.quotedUnit })}`}
      {chosen.currency !== head.currency ? (
        <span className="inline @min-[62rem]:block">
          {" "}{t("about", { amount: price(chosen.unitPriceReporting, head.currency) })}{" "}
          {words("atRate", { rate: format.number(chosen.fxRateApplied, { maximumFractionDigits: 4 }), date: say(chosen.fxRateAsOf) })}{" "}
          {chosen.fxRateIsStale ? words("staleRate") : null}
        </span>
      ) : null}
    </>
  );
}
