import { useTranslations } from "next-intl";

import { Screen } from "@/components/screen";
import type { OrderView } from "@/lib/orders/load";

import { OrderForm } from "./order-form";

/** A request's order to one supplier (ADR-0048). What it reads is the page's. */
export function OrderScreen({ view, today }: { view: OrderView; today: string }) {
  const t = useTranslations("purchaseOrder");
  const { tender, order, lines } = view;

  return (
    <Screen
      flush
      top={{
        kind: "back",
        href: `/tenders/${tender.id}`,
        label: tender.reference,
        here: t("title"),
        heading: false,
      }}
    >
      {/* One draft is one form, from before its first save until it is sent, and an Item is on
          one order at most. */}
      <OrderForm
        key={order?.sentOn ? order.id : `draft-${lines[0]?.itemId ?? order?.id}`}
        view={view}
        today={today}
      />
    </Screen>
  );
}
