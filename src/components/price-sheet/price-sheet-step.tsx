"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIsLive } from "@/components/ui/use-is-live";
import { defaultVat, parseVatRate, type PriceSheetSummary } from "@/lib/price-sheet/price-sheet";

/** Alternatives named before somebody asks for the rest, so Download stays in reach. */
const alternativesShown = 10;

export function PriceSheetStep({ tenderId }: { tenderId: string }) {
  const t = useTranslations("priceSheet");

  return (
    <Link href={`/tenders/${tenderId}/price-sheet/edit`} prefetch={false} className={buttonVariants()}>
      {t("open")}
    </Link>
  );
}

/** The file still goes to the browser by GET, with only the mark and this download's VAT. */
export function PriceSheetFoot({
  tenderId,
  summary,
  blocked = false,
  gross,
}: {
  tenderId: string;
  summary: PriceSheetSummary | "unreadable";
  blocked?: boolean;
  gross?: (rate: number) => string;
}) {
  const t = useTranslations("priceSheet");
  const [vat, setVat] = useState(defaultVat);
  const back = (
    <Link
      href={`/tenders/${tenderId}`}
      prefetch={false}
      className={buttonVariants({ variant: "outline" })}
    >
      {t("back")}
    </Link>
  );

  return (
    <div className="flex min-w-0 flex-col items-start gap-field wrap-anywhere @min-[62rem]:flex-row @min-[62rem]:justify-between">
      {summary === "unreadable" ? (
        <p className="type-subhead">{t("unreadable")}</p>
      ) : (
        <Understood summary={summary} />
      )}
      {summary === "unreadable" || summary.total === 0 ? back : (
        <Download
          tenderId={tenderId}
          mark={summary.mark}
          blocked={blocked}
          gross={gross}
          vat={vat}
          setVat={setVat}
        >
          {back}
        </Download>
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
    <div className="flex min-w-0 max-w-full flex-col gap-1">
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
              <li key={index} className="min-w-0 wrap-anywhere">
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
  blocked,
  gross,
  vat,
  setVat,
  children,
}: {
  tenderId: string;
  /** Of what is on the page, so that no file is made of anything else. */
  mark: string;
  blocked: boolean;
  gross?: (rate: number) => string;
  vat: string;
  setVat: (value: string) => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("priceSheet");
  const id = useId();
  const live = useIsLive();
  const [refused, setRefused] = useState(false);
  const [starting, setStarting] = useState(false);
  if (blocked && starting) setStarting(false);
  const rate = parseVatRate(vat);
  const wrong = refused && rate === null;

  return (
    <form
      method="get"
      action={`/tenders/${tenderId}/price-sheet`}
      className="flex min-w-0 max-w-full flex-col gap-field @min-[62rem]:flex-row @min-[62rem]:flex-wrap @min-[62rem]:items-center @min-[62rem]:justify-end"
      onSubmit={(event) => {
        if (!live || blocked) {
          event.preventDefault();
          return;
        }
        if (rate !== null) {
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
      <div className="flex min-w-0 flex-wrap items-center gap-label">
        <Label htmlFor={id}>{t("vat")}</Label>
        <Input
          id={id}
          name="vat"
          readOnly={!live}
          value={vat}
          inputMode="decimal"
          autoComplete="off"
          // As on the item list: the border says invalid and the ring says focus.
          className="max-w-24 text-right tabular-nums"
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
          onChange={(event) => {
            setVat(event.target.value);
            setStarting(false);
          }}
        />
        {wrong ? (
          <p id={`${id}-wrong`} role="alert" className="text-destructive basis-full text-sm">
            {t("wrongVat")}
          </p>
        ) : null}
      </div>
      {gross && rate !== null && !blocked ? (
        <p className="text-sm">{t("file.gross")} <strong className="money">{gross(rate)}</strong></p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!live || blocked} type="submit" className="min-w-11 lg:min-w-7">
          {t("download")}
        </Button>
        {children}
      </div>
      <p role="status" className="type-quiet empty:hidden">
        {blocked ? t("waiting") : starting ? t("starting") : null}
      </p>
    </form>
  );
}
