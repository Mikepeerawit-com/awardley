"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { SupplierDetailsForm } from "@/components/suppliers/supplier-details-form";
import type { PaperParty } from "@/lib/papers/paper";
import type { Supplier } from "@/lib/suppliers/details";

/** Who the order is to, as the page names them, and the form for what is kept of them. */
export function OrderSupplier({
  named,
  supplier,
}: {
  named: PaperParty;
  /** Null on a sent order, which keeps the words it was sent with. */
  supplier: Supplier | null;
}) {
  const t = useTranslations("purchaseOrder");
  const words = useTranslations("quotation");
  const [isOpen, setIsOpen] = useState(false);
  const under = [
    named.branch,
    named.address,
    named.taxNumber && words("taxNumber", { number: named.taxNumber }),
  ].filter(Boolean);
  const reach = supplier
    ? [supplier.contactPerson, supplier.phone, supplier.email].filter(Boolean)
    : [];

  return (
    <section aria-labelledby="order-supplier">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="order-supplier" className="text-ink-faint text-xs">
          {t("supplier")}
        </h2>
        {supplier === null ? null : (
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => setIsOpen(!isOpen)}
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
        <p className="text-muted-foreground text-sm">{reach.join(" · ")}</p>
      )}
      {supplier !== null && isOpen ? (
        <div className="mt-3">
          <SupplierDetailsForm
            key={supplier.id}
            supplier={supplier}
            onSaved={() => setIsOpen(false)}
          />
        </div>
      ) : null}
    </section>
  );
}
