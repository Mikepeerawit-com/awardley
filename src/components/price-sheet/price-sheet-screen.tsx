import { useTranslations } from "next-intl";

import { Screen } from "@/components/screen";
import { useDay } from "@/components/use-day";
import { offeredInstead } from "@/lib/price-sheet/price-sheet";
import { requestItems, shownPriceSheet, type RequestView } from "@/lib/tenders/request-items";

import { PriceTable } from "./price-table";

/** The same two reads as the request. Only the chosen price goes to the table. */
export function PriceSheetScreen({
  view,
  today,
}: {
  view: Extract<RequestView, { screen: "comparison" }>;
  today: string;
}) {
  const t = useTranslations("priceSheet");
  const words = useTranslations("tenders");
  const say = useDay(today);
  const { tender, priceSheet } = view;
  const { id, reference, clientName, title, clientSubmissionDeadline, reportingCurrency } = tender;
  const items = requestItems(view, tender.ownerUserId);
  const shown = shownPriceSheet(tender, items);
  const details = new Map(tender.items.map((item) => [item.id, item]));
  const readable = typeof priceSheet === "object" && priceSheet !== null &&
    shown.mark === priceSheet.mark && shown.leftOut === priceSheet.leftOut &&
    items.length === tender.items.length && items.length === view.sheet.items.length;

  return (
    <Screen flush top={{ kind: "back", href: `/tenders/${id}`, label: reference, here: t("open"), heading: false }}>
      <header className="flex flex-wrap items-end justify-between gap-3 px-4 py-4 wrap-anywhere lg:px-12">
        <div>
          <h1 className="type-display">{t("open")}</h1>
          <p className="text-muted-foreground text-sm">{clientName} · {title}</p>
        </div>
        <p className="text-sm">
          <span className="field-label mr-3 lg:block">{words("clientSubmissionDeadline")}</span>
          {say(clientSubmissionDeadline)}
        </p>
      </header>
      <PriceTable
        key={id}
        tenderId={id}
        head={{ reference, clientName, currency: reportingCurrency, date: today }}
        summary={readable ? shown : "unreadable"}
        rows={items.flatMap(({ id, number, productName, quantity, unit, outcome, chosen, sheet }) => {
          const item = details.get(id);
          if (!sheet || !item) return [];
          return [{
            id, number, productName, quantity, unit, outcome, chosen,
            hasPrices: sheet.quotes.length > 0,
            specification: item.description,
            clientRequestNumber: item.clientRequestNumber,
            materialCode: item.materialCode,
            offeredInstead: offeredInstead(chosen),
            sellingPricePerUnit: sheet.sellingPricePerUnit,
            landedCostPerUnit: sheet.landedCostPerUnit,
            landedCostConfirmedAt: sheet.landedCostConfirmedAt,
          }];
        })}
      />
    </Screen>
  );
}
