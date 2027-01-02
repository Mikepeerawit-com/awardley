"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { rememberOpener } from "@/components/panel/opener";
import { useWays } from "@/components/suppliers/ways";
import type { OrderView } from "@/lib/orders/load";
import type { PaperParty } from "@/lib/papers/paper";

/** Who the order is to, as the page names them, and the way to the form for what is kept of them. */
export function OrderSupplier({
  named,
  supplier,
}: {
  named: PaperParty;
  /** Null on a sent order, which keeps the words it was sent with. */
  supplier: OrderView["supplier"];
}) {
  const t = useTranslations("purchaseOrder");
  const words = useTranslations("quotation");
  const say = useWays();
  const router = useRouter();
  const under = [
    named.branch,
    named.address,
    named.taxNumber && words("taxNumber", { number: named.taxNumber }),
  ].filter(Boolean);
  const reach = supplier ? [supplier.contactPerson, ...say(supplier)].filter(Boolean) : [];

  return (
    <section aria-labelledby="order-supplier">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="order-supplier" className="text-ink-faint text-xs">
          {t("supplier")}
        </h2>
        {supplier === null ? null : (
          <button
            type="button"
            onClick={(event) => {
              rememberOpener(event.currentTarget);
              // The boxes for a paper stand open: they are what somebody comes for from here.
              router.push(`/suppliers/${supplier.id}/edit?for=order`, { scroll: false });
            }}
            className="min-h-11 min-w-11 text-right underline underline-offset-4 lg:min-h-7"
          >
            {words("change")}
          </button>
        )}
      </div>
      <p className="font-medium">{named.name}</p>
      {under.length === 0 ? null : (
        <p className="text-muted-foreground text-sm whitespace-pre-line">{under.join(" · ")}</p>
      )}
      {reach.length === 0 ? null : (
        <p className="text-muted-foreground text-sm wrap-anywhere">{reach.join(" · ")}</p>
      )}
    </section>
  );
}
