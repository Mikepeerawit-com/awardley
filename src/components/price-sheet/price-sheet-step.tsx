"use client";

import { Popover } from "@base-ui/react/popover";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Pop } from "@/components/request/pop";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { defaultVat, parseVatRate, type PriceSheetSummary } from "@/lib/price-sheet/price-sheet";

/** Alternatives named before somebody asks for the rest, so Download stays in reach. */
const alternativesShown = 10;

/**
 * **One button, and what opens under it** (ADR-0045): what the sheet will say, the VAT, and
 * Download. From the bottom of the screen on a phone.
 *
 * `main` is the page's one filled button, where making the price sheet is the next step.
 * While its panel is open the filled one is Download, so the button behind steps back.
 */
export function PriceSheetStep({
  tenderId,
  summary,
  main = false,
  defaultOpen = false,
}: {
  tenderId: string;
  summary: PriceSheetSummary | "unreadable";
  main?: boolean;
  /** Open at rest — for the layout guards and the contact sheet. */
  defaultOpen?: boolean;
}) {
  const t = useTranslations("priceSheet");
  const [open, setOpen] = useState(defaultOpen);

  return (
    <Pop
      open={open}
      onOpenChange={setOpen}
      label={t("open")}
      align="start"
      sheet
      trigger={
        <Popover.Trigger render={<Button variant={main && !open ? "default" : "outline"} />}>
          {t("open")}
        </Popover.Trigger>
      }
    >
      <PriceSheetPanel tenderId={tenderId} summary={summary} onClose={() => setOpen(false)} />
    </Pop>
  );
}

/**
 * What the sheet will say, the VAT, and Download.
 *
 * A plain form to a plain address, so the browser does the downloading and the page stays
 * where it is. The VAT rate is this download's alone and is stored nowhere.
 */
export function PriceSheetPanel({
  tenderId,
  summary,
  onClose,
}: {
  tenderId: string;
  /** `"unreadable"` has nothing to confirm, and so nothing to download. */
  summary: PriceSheetSummary | "unreadable";
  onClose: () => void;
}) {
  const t = useTranslations("priceSheet");

  return (
    <div className="flex min-w-0 flex-col gap-field p-3 lg:w-80">
      {summary === "unreadable" ? (
        <p className="type-subhead">{t("unreadable")}</p>
      ) : (
        <Understood summary={summary} />
      )}
      {summary === "unreadable" || summary.total === 0 ? (
        <Button
          type="button"
          variant="outline"
          className="min-w-11 lg:min-w-7 self-start"
          onClick={onClose}
        >
          {t("close")}
        </Button>
      ) : (
        <Download tenderId={tenderId} mark={summary.mark} onClose={onClose} />
      )}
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
              className="self-start"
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

function Download({
  tenderId,
  mark,
  onClose,
}: {
  tenderId: string;
  /** Of what is on the page, so that no file is made of anything else. */
  mark: string;
  onClose: () => void;
}) {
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
      <input type="hidden" name="shown" value={mark} />
      <div className="flex min-w-0 flex-col gap-label">
        <Label htmlFor={id}>{t("vat")}</Label>
        <Input
          id={id}
          name="vat"
          value={vat}
          inputMode="decimal"
          autoComplete="off"
          // As on the item list: the border says invalid and the ring says focus.
          className="max-w-32"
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
        <Button type="submit" className="min-w-11 lg:min-w-7">
          {t("download")}
        </Button>
        <Button type="button" variant="outline" className="min-w-11 lg:min-w-7" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
      <p role="status" className="type-quiet empty:hidden">
        {starting ? t("starting") : null}
      </p>
    </form>
  );
}
