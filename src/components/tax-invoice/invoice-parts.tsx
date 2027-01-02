"use client";

import { NextIntlClientProvider, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { Top } from "@/components/frame/top-line";
import { Screen } from "@/components/screen";
import { ShownOrg } from "@/components/shown-org";
import th from "@/messages/th.json";

/**
 * **These pages speak Thai to everyone** (ADR-0049), whatever language the reader has chosen: what
 * is inside reads `th.json`, the parts that it shares with other pages included. The menu and the
 * bar round them stay in the reader's own language.
 */
export function InThai({ orgId, children }: { orgId: string; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="th" messages={th}>
      <ShownOrg orgId={orgId}>
        <div lang="th" className="contents">
          {children}
        </div>
      </ShownOrg>
    </NextIntlClientProvider>
  );
}

/** Drawn in the browser too, so that its top line is in the language of the page. */
export function InvoiceScreen({ top, children }: { top: Top; children: ReactNode }) {
  return (
    <Screen top={top} flush fill>
      {children}
    </Screen>
  );
}

/** Inside one: the way back is to the start. */
export function InsideInvoices({ here, children }: { here: string; children: ReactNode }) {
  const t = useTranslations("taxInvoices");

  return (
    <InvoiceScreen
      top={{ kind: "back", href: "/tax-invoices", label: t("title"), here, heading: false }}
    >
      {children}
    </InvoiceScreen>
  );
}

/** Where the words of these pages stand, in from both edges. The bands and lines run on past it. */
export const column = "w-full max-w-5xl px-4 lg:px-12";

/** A list's heading on its band, what it counts in, and one thing to press at the end. */
export function Band({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="bg-band">
      <div
        className={`${column} flex min-h-11 flex-wrap items-center justify-between gap-x-3 lg:min-h-8`}
      >
        <h2 id={id} className="font-medium">
          {title}
          {aside ? (
            <span className="text-muted-foreground ml-2 font-normal">{aside}</span>
          ) : null}
        </h2>
        {children}
      </div>
    </div>
  );
}

/** Words that do something, where a button would be too much. */
export const wordKey =
  "flex min-h-11 w-fit min-w-11 items-center underline underline-offset-4 disabled:text-ink-faint aria-disabled:text-ink-faint lg:min-h-7";

/** A text that is shorter on a phone. */
export function Either({ wide, narrow }: { wide: ReactNode; narrow: ReactNode }) {
  return (
    <>
      <span className="hidden lg:inline">{wide}</span>
      <span className="lg:hidden">{narrow}</span>
    </>
  );
}

/** One choice of two or a few, in equal parts of a strip, with what it is about over it. */
export function Halves<T extends string>({
  id,
  label,
  choices,
  chosen,
  onChoose,
  disabled = false,
}: {
  id: string;
  label: string;
  choices: { value: T; label: string }[];
  chosen: T | "";
  onChoose: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span id={`${id}-label`} className="text-muted-foreground text-xs">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        className="bg-field rounded-control grid h-12 auto-cols-fr grid-flow-col p-0.5 lg:h-8"
      >
        {choices.map((choice) => (
          <label
            key={choice.value}
            className={`has-focus-visible:outline-ring flex items-center justify-center rounded-[6px] border border-transparent has-focus-visible:outline-2 lg:rounded-[4px] ${
              choice.value === chosen
                ? "border-key-line shadow-key bg-[var(--seg-on)]"
                : "text-muted-foreground"
            }`}
          >
            <input
              type="radio"
              name={id}
              value={choice.value}
              checked={choice.value === chosen}
              disabled={disabled}
              onChange={() => onChoose(choice.value)}
              className="sr-only"
            />
            {choice.label}
          </label>
        ))}
      </div>
    </div>
  );
}
