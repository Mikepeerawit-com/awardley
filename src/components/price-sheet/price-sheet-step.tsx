"use client";

import { useId, useRef, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { defaultVat, parseVatRate, type PriceSheetSummary } from "@/lib/price-sheet/price-sheet";

/** Alternatives named before somebody asks for the rest, so Download stays in reach. */
const alternativesShown = 10;

/**
 * One button, and one short step: what the sheet will say, the VAT, and Download.
 *
 * A plain form to a plain address, so the browser does the downloading and the page stays
 * where it is. The VAT rate is this download's alone and is stored nowhere.
 */
export function PriceSheetStep({
  tenderId,
  summary,
  defaultOpen = false,
}: {
  tenderId: string;
  /** `"unreadable"` has nothing to confirm, and so nothing to download. */
  summary: PriceSheetSummary | "unreadable";
  /** Open at rest — for the layout guards and the contact sheet. */
  defaultOpen?: boolean;
}) {
  const t = useTranslations("priceSheet");
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(defaultOpen);

  function close() {
    setOpen(false);
    toggleRef.current?.focus();
  }

  return (
    <div className="flex min-w-0 flex-col gap-field">
      <Button
        ref={toggleRef}
        type="button"
        variant="outline"
        className="h-11 self-start"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <FileSpreadsheet aria-hidden="true" />
        {t("open")}
      </Button>

      {open ? (
        <div
          id={id}
          className="bg-card rounded-surface shadow-surface flex min-w-0 flex-col gap-field p-4"
        >
          {summary === "unreadable" ? (
            <p className="type-subhead">{t("unreadable")}</p>
          ) : (
            <Understood summary={summary} />
          )}
          {summary === "unreadable" || summary.total === 0 ? (
            <Button
              type="button"
              variant="outline"
              className="h-11 min-w-11 self-start"
              onClick={close}
            >
              {t("close")}
            </Button>
          ) : (
            <Download tenderId={tenderId} onClose={close} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function Understood({ summary }: { summary: PriceSheetSummary }) {
  const t = useTranslations("priceSheet");
  const [showAll, setShowAll] = useState(false);
  const { priced, total, leftOut, alternatives } = summary;
  const shown = showAll ? alternatives : alternatives.slice(0, alternativesShown);

  if (total === 0) {
    return <p className="type-subhead">{t("allLeftOut")}</p>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="type-subhead">
        {priced === 0
          ? t("nonePriced")
          : total === 1
            ? t("onePriced")
            : t("priced", { priced, total })}
      </p>
      {priced < total ? (
        <p className="type-quiet">{t("unpriced", { count: total - priced })}</p>
      ) : null}
      {leftOut > 0 ? <p className="type-quiet">{t("leftOut", { count: leftOut })}</p> : null}

      {alternatives.length > 0 ? (
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          <p className="text-sm font-medium">{t("alternatives", { count: alternatives.length })}</p>
          <ul className="flex min-w-0 flex-col gap-2 text-sm">
            {shown.map(({ productName, offeredInstead }, index) => (
              <li key={index} className="min-w-0 break-words">
                {productName}
                <span className="text-muted-foreground block">
                  {t("offeredInstead", { name: offeredInstead })}
                </span>
              </li>
            ))}
          </ul>
          {shown.length < alternatives.length ? (
            <Button
              type="button"
              variant="outline"
              className="h-11 self-start"
              onClick={() => setShowAll(true)}
            >
              {t("showAll", { count: alternatives.length })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Download({ tenderId, onClose }: { tenderId: string; onClose: () => void }) {
  const t = useTranslations("priceSheet");
  const id = useId();
  const [vat, setVat] = useState(defaultVat);
  const [refused, setRefused] = useState(false);
  const [starting, setStarting] = useState(false);
  const wrong = refused && parseVatRate(vat) === null;

  return (
    <form
      method="get"
      action={`/tenders/${tenderId}/price-sheet`}
      className="flex min-w-0 flex-col gap-field"
      onSubmit={(event) => {
        if (parseVatRate(vat) !== null) {
          setRefused(false);
          setStarting(true);
          return;
        }

        event.preventDefault();
        setStarting(false);
        setRefused(true);
        document.getElementById(id)?.focus();
      }}
    >
      <div className="flex min-w-0 flex-col gap-label">
        <Label htmlFor={id}>{t("vat")}</Label>
        <Input
          id={id}
          name="vat"
          value={vat}
          inputMode="decimal"
          autoComplete="off"
          // As on the item list: the border says invalid and the ring says focus.
          className="h-11 max-w-32 aria-invalid:ring-0 aria-invalid:ring-ring aria-invalid:focus-visible:ring-3 dark:aria-invalid:border-destructive dark:aria-invalid:ring-ring"
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
          onChange={(event) => {
            setVat(event.target.value);
            setStarting(false);
          }}
        />
        {wrong ? (
          <p id={`${id}-wrong`} role="alert" className="text-destructive text-sm">
            {t("wrongVat")}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" className="h-11 min-w-11">
          {t("download")}
        </Button>
        <Button type="button" variant="outline" className="h-11 min-w-11" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
      <p role="status" className="type-quiet empty:hidden">
        {starting ? t("starting") : null}
      </p>
    </form>
  );
}
