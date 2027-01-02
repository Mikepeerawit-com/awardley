"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Fact, SignBox } from "@/components/papers/form-parts";
import { PaperPage } from "@/components/papers/paper-page";
import { Button, buttonVariants } from "@/components/ui/button";
import type { IssuedView } from "@/lib/invoices/load";
import { invoicePaper } from "@/lib/invoices/paper";
import { paperDate } from "@/lib/papers/paper";
import { cn } from "@/lib/utils";

import { column, InsideInvoices, wordKey } from "./invoice-parts";

/** An issued invoice: what it says, and its file. There is nothing on it to type. */
export function IssuedScreen({ invoice }: { invoice: IssuedView }) {
  const t = useTranslations("taxInvoices");
  const { says, terms, pictures } = invoice;
  const paper = invoicePaper(says, invoice.lines, terms, invoice.number);
  // Off every time the page is opened, and kept nowhere. It is for the pictures that were there:
  // with others in their place it is to be ticked again.
  const [signsWith, setSignsWith] = useState<string | null>(null);
  const signs = invoice.maySign && signsWith === invoice.signMark;
  const [isSeen, setIsSeen] = useState(false);

  return (
    <InsideInvoices here={invoice.number}>
      <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,40%)]">
        <div className={cn(column, "flex min-w-0 flex-col gap-5 py-4 wrap-anywhere lg:py-5")}>
          <header>
            <h1 className="type-display">{t("issued.title", { number: invoice.number })}</h1>
            <p role="status">{t("issued.issuedOn", { date: paperDate(invoice.issuedOn) })}</p>
            <p className="text-muted-foreground">{t("issued.kept")}</p>
          </header>
          <dl className="grid gap-x-10 gap-y-1 lg:flex lg:flex-wrap">
            <Fact label={t("po.client")}>{says.client.name}</Fact>
            <Fact label={t("column.date")}>{paperDate(terms.invoicedOn)}</Fact>
            <Fact label={t("issued.due")}>{paperDate(terms.dueOn)}</Fact>
            <Fact label={t("po.totalWithVat")}>
              <span className="tabular-nums">
                {t("po.baht", { amount: paper.total.amount.replace(/[^\d.,]/g, "") })}
              </span>
            </Fact>
          </dl>
          <Link
            href={`/tax-invoices/po/${invoice.poId}`}
            prefetch={false}
            className={cn(wordKey, "-mt-3")}
          >
            {t("issued.toPo", { number: says.poNumber })}
          </Link>
          <div className="border-hairline-soft flex flex-col gap-4 border-t pt-4">
            {invoice.maySign ? (
              <SignBox
                pictures={pictures}
                checked={signs}
                onChange={(checked) => setSignsWith(checked ? invoice.signMark : null)}
              />
            ) : null}
            <div className="grid gap-2 lg:flex">
              {/* An attachment, so the page stays where it is. */}
              <a
                href={`/tax-invoices/${invoice.id}/pdf${
                  signs ? `?${new URLSearchParams({ sign: invoice.signMark })}` : ""
                }`}
                className={buttonVariants()}
              >
                {t("issued.download")}
              </a>
              <Button
                variant="outline"
                className="lg:hidden"
                aria-expanded={isSeen}
                onClick={() => setIsSeen(!isSeen)}
              >
                {t(isSeen ? "delivery.hide" : "issued.see")}
              </Button>
            </div>
            <p className="text-muted-foreground text-sm">{t("issued.copies")}</p>
          </div>
        </div>
        <section
          aria-labelledby="invoice-page"
          className={cn(
            "bg-band border-hairline-soft min-w-0 px-4 py-4 lg:block lg:border-l lg:px-8 lg:py-5",
            !isSeen && "hidden",
          )}
        >
          <h2 id="invoice-page" className="text-muted-foreground mb-3">
            {t("delivery.page")}
          </h2>
          <PaperPage
            paper={paper}
            pictures={signs ? pictures : { ...pictures, signature: null, stamp: null }}
            label={t("delivery.page")}
          />
        </section>
      </div>
    </InsideInvoices>
  );
}
