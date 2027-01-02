import Link from "next/link";
import { useTranslations } from "next-intl";

import { PanelLink } from "@/components/panel/panel-link";
import { usePrice } from "@/components/request/amount";
import { heads, row, Rows, underHeads, WaitingAsks } from "@/components/suppliers/rows";
import { useWays } from "@/components/suppliers/ways";
import { Button } from "@/components/ui/button";
import { useDay, useFullDay } from "@/components/use-day";
import type { ListedSupplier, WaitingAsk } from "@/lib/suppliers/load";
import { cn } from "@/lib/utils";

const columns = "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(7.5rem,max-content)]";

/**
 * **Suppliers** (ADR-0050): who was asked and has not answered, and then everybody by name, with
 * the newest price of theirs that this reader may see.
 */
export function SupplierList({
  suppliers,
  waiting,
  search,
  today,
}: {
  suppliers: ListedSupplier[];
  waiting: WaitingAsk[];
  /** Blank where nobody searches. */
  search: string;
  /** The day in the org's timezone, resolved at the page (ADR-0010). */
  today: string;
}) {
  const t = useTranslations("suppliers");
  const clear = useTranslations("tenders.filter")("clearText");

  if (suppliers.length === 0 && waiting.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 px-4 py-3 lg:pr-5 lg:pl-12">
        <p className="text-muted-foreground max-w-[560px] wrap-anywhere">
          {search === "" ? t("empty") : t("noMatch", { text: search })}
        </p>
        {search === "" ? (
          <Button nativeButton={false} render={<PanelLink href="/suppliers/new" />}>
            {t("add")}
          </Button>
        ) : (
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/suppliers" prefetch={false} />}
          >
            {clear}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="pb-4">
      <WaitingAsks waiting={waiting} today={today} />
      {suppliers.length === 0 ? null : (
        <Rows id="all-suppliers" title={t(search === "" ? "all" : "found")} count={suppliers.length}>
          <div aria-hidden className={cn(heads, columns)}>
            <span>{t("supplier")}</span>
            <span>{t("contact")}</span>
            <span className="col-span-2">{t("lastPrice")}</span>
          </div>
          <ul>
            {suppliers.map((supplier) => (
              <SupplierRow key={supplier.id} supplier={supplier} today={today} />
            ))}
          </ul>
        </Rows>
      )}
    </div>
  );
}

function SupplierRow({ supplier, today }: { supplier: ListedSupplier; today: string }) {
  const t = useTranslations("suppliers");
  const near = useDay(today);
  const full = useFullDay();
  const price = usePrice();
  const [way] = useWays()(supplier);
  const quiet = "text-muted-foreground block text-[13px] leading-5 lg:text-sm";

  return (
    <li
      className={cn(
        row,
        underHeads,
        "hover:bg-hover grid-cols-[minmax(0,1fr)_auto]",
        columns,
      )}
    >
      <span className="min-w-0 self-start lg:self-center">
        <Link
          href={`/suppliers/${supplier.id}`}
          prefetch={false}
          className="font-medium after:absolute after:inset-0"
        >
          {supplier.name}
        </Link>
        <span className={quiet}>{supplier.sells}</span>
      </span>
      <span className="min-w-0 max-lg:hidden">
        {supplier.contactPerson === "" ? null : <span className="block">{supplier.contactPerson}</span>}
        <span className={quiet}>{way}</span>
      </span>
      {supplier.price === null ? (
        <span className="text-muted-foreground self-start text-[13px] leading-5 max-lg:text-right lg:col-span-2 lg:self-center lg:text-sm">
          {t("noPrice")}
        </span>
      ) : (
        <>
          <span className="min-w-0 max-lg:hidden">
            {supplier.price.item}
            <span className={quiet}>{full(supplier.price.on)}</span>
          </span>
          <span className="self-start text-right whitespace-nowrap lg:self-center">
            <span className="tabular-nums">{price(supplier.price.amount, supplier.price.currency)}</span>
            <span className={cn(quiet, "lg:hidden")}>{near(supplier.price.on)}</span>
          </span>
        </>
      )}
    </li>
  );
}
