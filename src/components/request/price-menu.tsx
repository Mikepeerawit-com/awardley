"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { selectQuoteAction } from "@/app/actions/comparison";
import { deleteQuoteAction, ruleOutQuoteAction } from "@/app/actions/quotes";
import { SelectionProblemNotice } from "@/components/comparison/selection-problem";
import { PanelLink } from "@/components/panel/panel-link";
import { QuoteProblemNotice } from "@/components/quotes/quote-problem";
import { useChoiceMoved } from "@/components/request/choice-moved";
import {
  MoreTrigger,
  Pop,
  RiskyMenuAction,
  menuRow,
  useMenuAction,
} from "@/components/request/pop";
import { useHandsOnFocus, whileBusy } from "@/components/ui/keeps-focus";
import type { SelectionProblem } from "@/lib/comparison/sheet";

/**
 * **What can be done with one price, besides choosing it**, behind its "···": correct it,
 * its photos, take back the choice, rule it out, delete it.
 *
 * `isOwner` decides the Owner's lines (ADR-0044); everybody else has only prices of their own
 * here, and is never told that one of them was ruled out or chosen.
 */
export function PriceMenu({
  tenderId,
  itemId,
  quoteId,
  supplierName,
  isOwner,
  isChosen,
  isRuledOut,
  reportingCurrency,
}: {
  tenderId: string;
  itemId: string;
  quoteId: string;
  supplierName: string;
  isOwner: boolean;
  isChosen: boolean;
  isRuledOut: boolean;
  reportingCurrency: string;
}) {
  const t = useTranslations("tenders.request");
  const words = useTranslations("quotes");
  const ruling = useTranslations("comparison.quote");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const form = `/tenders/${tenderId}/items/${itemId}/quote/${quoteId}/edit`;
  // The menu is gone by the time the panel closes, so the keyboard goes back to its "···".
  const trigger = `price-menu-${quoteId}`;
  const label = t("morePrice", { supplier: supplierName });
  const menu = useRef<HTMLDivElement>(null);
  // A price that is deleted takes its row and this menu along: on from the Item it was of.
  const place = useHandsOnFocus<HTMLSpanElement>(
    (gone) => {
      const item = gone.closest(".item");

      return () => item?.querySelector<HTMLElement>("h3 button");
    },
    menu,
  );

  return (
    <span ref={place} className="c-more flex justify-end">
      <Pop
        open={open}
        onOpenChange={setOpen}
        label={label}
        trigger={<MoreTrigger id={trigger} label={label} />}
        popupRef={menu}
      >
        <PanelLink href={form} opener={trigger} onClick={close} className={menuRow}>
          {words("edit")}
        </PanelLink>
        <PanelLink href={`${form}?photos=1`} opener={trigger} onClick={close} className={menuRow}>
          {words("photos.attach")}
        </PanelLink>
        {isOwner && isChosen ? (
          <TakeBack tenderId={tenderId} itemId={itemId} quoteId={quoteId} onSaved={close} />
        ) : null}
        {isOwner && !isRuledOut ? (
          <RiskyMenuAction
            action={ruleOutQuoteAction}
            fields={{ tenderId, quoteId }}
            costsTheChoice={isChosen}
            onSaved={close}
            words={{
              do: ruling("ruleOut"),
              doing: ruling("rulingOut"),
              ask: ruling("ruleOutPrompt", { supplier: supplierName }),
              why: ruling("ruleOutClearsSelection"),
              confirm: ruling("ruleOutConfirm"),
              keep: ruling("ruleOutCancel"),
            }}
            problem={(error) => (
              <QuoteProblemNotice error={error} reportingCurrency={reportingCurrency} />
            )}
          />
        ) : null}
        <RiskyMenuAction
          action={deleteQuoteAction}
          fields={{ tenderId, quoteId }}
          costsTheChoice={isChosen}
          onSaved={close}
          danger
          words={{
            do: words("delete"),
            doing: words("deleting"),
            ask: words("deletePrompt", { supplier: supplierName }),
            why: words("error.clears_selection"),
            confirm: words("deleteConfirm"),
            keep: words("deleteCancel"),
          }}
          problem={(error) => (
            <QuoteProblemNotice error={error} reportingCurrency={reportingCurrency} />
          )}
        />
      </Pop>
    </span>
  );
}

/**
 * Takes the choice of this price back, and never another price's: `act` says which was meant.
 *
 * Where the choice had moved meanwhile the page is drawn again, and this price may no longer be
 * on it. So the menu closes, and the Item says what happened.
 */
function TakeBack({
  tenderId,
  itemId,
  quoteId,
  onSaved,
}: {
  tenderId: string;
  itemId: string;
  quoteId: string;
  onSaved: () => void;
}) {
  const t = useTranslations("tenders.request.price");
  const sayItMoved = useChoiceMoved();
  const [state, formAction, isPending] = useMenuAction<SelectionProblem>(
    async (previous, formData) => {
      const answer = await selectQuoteAction(previous, formData);

      if (answer.error !== "changed") return answer;

      sayItMoved();

      return {};
    },
    onSaved,
  );

  return (
    <form action={formAction}>
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="tenderItemId" value={itemId} />
      <input type="hidden" name="quoteId" value={quoteId} />
      <input type="hidden" name="act" value="take_back" />
      <button type="submit" className={menuRow} {...whileBusy(isPending)}>
        {t(isPending ? "clearing" : "clear")}
      </button>
      <SelectionProblemNotice error={state.error} />
    </form>
  );
}
