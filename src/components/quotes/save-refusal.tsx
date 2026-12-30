"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { PanelRefusal } from "@/components/panel/panel";
import type { SaveState } from "@/components/quotes/use-quote-save";
import { itemHref } from "@/components/request/opened";

/**
 * Why the panel did not save, in the reader's language.
 *
 * Where an earlier press may have saved it, that is said for as long as the panel is open, with
 * the way to look: the page under the panel is as old as the panel is, and closing it would lose
 * what was typed and picked. So the Item opens beside it, read again.
 */
export function SaveRefusal({
  state: { error, unanswered },
  tenderId,
  tenderItemId,
  reportingCurrency,
}: {
  state: SaveState;
  tenderId: string;
  tenderItemId: string;
  /** The Tender's Reporting Currency, for the refusal that names it (ADR-0036). */
  reportingCurrency: string;
}) {
  const t = useTranslations("quotes");

  if (error === undefined && unanswered === undefined) return null;

  const refused =
    error === undefined
      ? null
      : error === "offline"
        ? t(unanswered === undefined ? "notSaved.offline" : "notSaved.offlineAgain")
        : t(`error.${error}`, { currency: reportingCurrency });

  if (unanswered === undefined) return <PanelRefusal>{refused}</PanelRefusal>;

  return (
    <>
      {/* It brings itself into sight, with room under it for the link. */}
      <PanelRefusal className="scroll-mb-12 lg:scroll-mb-8">
        {refused === null ? null : <span className="mb-2 block">{refused}</span>}
        <span>{t(`notSaved.unanswered.${unanswered}`)}</span>
      </PanelRefusal>
      <Link
        href={itemHref(tenderId, tenderItemId)}
        prefetch={false}
        target="_blank"
        rel="noopener"
        className="flex min-h-11 w-fit items-center text-sm underline underline-offset-3 lg:min-h-7"
      >
        {t("notSaved.look")}
      </Link>
    </>
  );
}
