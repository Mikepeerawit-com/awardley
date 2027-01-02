"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { deleteQuoteAction, updateQuoteAction } from "@/app/actions/quotes";
import { announce } from "@/components/frame/announcer";
import {
  PanelBody,
  PanelFoot,
  PanelNotice,
  panelAside,
  panelMain,
  usePanelClose,
} from "@/components/panel/panel";
import {
  QuoteFieldInputs,
  showInvalidField,
  useSaveLabel,
} from "@/components/quotes/quote-fields";
import { usePrice } from "@/components/request/amount";
import { SupplierShown } from "@/components/quotes/supplier-shown";
import { SaveRefusal } from "@/components/quotes/save-refusal";
import { useAnswers } from "@/components/quotes/use-answers";
import { useQuoteSave } from "@/components/quotes/use-quote-save";
import { Button } from "@/components/ui/button";
import { useHandsOnFocus, whileBusy } from "@/components/ui/keeps-focus";
import { useIsLive } from "@/components/ui/use-is-live";
import type { SubmittedQuote } from "@/lib/quotes/quote-form";

/**
 * Correcting a Quote that is already written down: the same form as adding one, with the
 * stored Quote in it.
 *
 * **No currency input.** The currency is shown and not offered: it decides what the stored
 * `unit_price` means, so changing it is a different Quote rather than a correction (ADR-0018),
 * and the server has no field to read it from on this path. The sentence under the price says
 * so, and what the correction takes the place of.
 *
 * ## Deleting asks only when it costs something
 *
 * A Quote that is its Item's Selected Quote takes the selection with it, so the first press
 * asks, naming that. Every other price goes on one press, as it does from the menu of its row.
 * `deleteQuote` refuses an unconfirmed delete of a Selected Quote anyway, and that refusal is
 * the second way into the same question, for a price chosen while this panel was open.
 */
export function EditQuoteForm({
  tenderId,
  tenderItemId,
  quoteId,
  supplierId,
  defaults,
  isSelected,
  reportingCurrency,
  openMore,
  about,
  converted,
  photos,
  isWaiting = false,
}: {
  tenderId: string;
  tenderItemId: string;
  quoteId: string;
  /** Whom it is from. */
  supplierId: string;
  /** The Quote as it stands, in the shape the inputs seed from. */
  defaults: SubmittedQuote;
  /** Whether it is the Item's Selected Quote, and so costs a decision to delete. */
  isSelected: boolean;
  /**
   * The Tender's Reporting Currency, a different thing from the currency this supplier quoted
   * in. Carried so that a refusal can name it: re-freezing can still fail for want of a rate.
   */
  reportingCurrency: string;
  /** Arriving for the photos, which are behind More. */
  openMore?: boolean;
  /** What the price is for, at the top of the panel. */
  about?: ReactNode;
  /** What the stored price is in the Tender's Reporting Currency. */
  converted?: ReactNode;
  /** Its photos, told whether the price is being saved. */
  photos?: (isSaving: boolean) => ReactNode;
  /**
   * A photo is being added or removed. Saving would close the panel over the answer to that,
   * so it waits.
   */
  isWaiting?: boolean;
}) {
  const t = useTranslations("quotes");
  const price = usePrice();
  const close = usePanelClose();
  // What this correction takes the place of. Not read off the page again: saving refreshes the
  // page under the panel, and the sentence would then name the new price as the old one.
  const [stored] = useState(defaults);
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>({
    id: supplierId,
    name: defaults.supplierName,
  });
  const { form, typed, read } = useAnswers(stored, { currency: stored.currency });
  const label = useSaveLabel(typed);
  const isLive = useIsLive();
  const [isAsking, setIsAsking] = useState(false);
  /** Which of the two was pressed last, and so whose refusal there is to read. */
  const [last, setLast] = useState<"correction" | "removal" | null>(null);

  const correction = useQuoteSave("correcting", async (formData) => {
    const answer = await updateQuoteAction({}, formData);

    if (answer.error !== undefined) return answer;

    announce(t("saved"));
    close();

    return { closes: true };
  });

  const removal = useQuoteSave("deleting", async (formData) => {
    const answer = await deleteQuoteAction({}, formData);

    if (answer.error === "clears_selection") setIsAsking(true);
    if (answer.error !== undefined) return answer;

    announce(t("deleted"));
    close();

    return { closes: true };
  });

  const isSaving = correction.isBusy || removal.isBusy;
  const isBusy = isSaving || isWaiting;
  const refusal = last === null ? {} : { correction, removal }[last].state;

  function remove(clearingSelection: boolean) {
    if (isBusy) return;

    setLast("removal");
    removal.press({
      tenderId,
      quoteId,
      ...(clearingSelection ? { clearingSelection: "true" } : {}),
    });
  }

  function ask(isAsked: boolean) {
    setLast(null);
    setIsAsking(isAsked);
  }

  return (
    <form
      ref={form}
      onChange={({ target }) => {
        read();
        // Deleted, it is only a name, once that is typed again.
        if (
          correction.state.error === "supplier_gone" &&
          target instanceof HTMLInputElement &&
          target.name === "supplierName"
        ) {
          setSupplier(null);
        }
      }}
      onSubmit={(event) => {
        if (removal.isBusy || isWaiting) return event.preventDefault();

        setLast("correction");
        correction.form.onSubmit(event);
      }}
      onInvalidCapture={showInvalidField}
      className="flex min-h-0 flex-1 flex-col"
    >
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="tenderItemId" value={tenderItemId} />
      <input type="hidden" name="quoteId" value={quoteId} />
      <SupplierShown supplier={supplier} />

      <PanelBody>
        {about}
        <QuoteFieldInputs
          defaults={stored}
          typed={typed}
          reportingCurrency={reportingCurrency}
          replaces={price(Number(stored.unitPrice), stored.currency)}
          converted={converted}
          state={correction.state}
          openMore={openMore}
          photos={photos?.(isSaving)}
        />
        {isSaving ? null : isAsking ? (
          <PanelNotice className="mt-auto flex flex-col gap-1 pt-4 pb-2">
            <span className="font-medium">
              {t("deletePrompt", { supplier: stored.supplierName })}
            </span>
            <span className="text-muted-foreground">{t("error.clears_selection")}</span>
          </PanelNotice>
        ) : null}
        {/* Under the question too: "Delete it" may be refused, for a reason of its own. */}
        {isSaving || refusal.error === "clears_selection" ? null : (
          <SaveRefusal
            state={refusal}
            tenderId={tenderId}
            tenderItemId={tenderItemId}
            reportingCurrency={reportingCurrency}
          />
        )}
      </PanelBody>

      <PanelFoot>
        {isAsking ? (
          <>
            {removal.isBusy ? null : <KeepIt onClick={() => ask(false)} />}
            {/* A button of its own, not Save turning red: that would fade from one to the other. */}
            <Button
              key="delete"
              type="button"
              variant="destructive"
              focusableWhenDisabled
              disabled={isBusy}
              className={panelMain}
              onClick={() => remove(true)}
            >
              {removal.isBusy ? t("deleting") : t("deleteConfirm")}
            </Button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-delete
              className={panelAside}
              {...whileBusy(isBusy)}
              onClick={() => {
                if (isBusy) return;
                if (isSelected) ask(true);
                else remove(false);
              }}
            >
              {removal.isBusy ? t("deleting") : t("delete")}
            </button>
            <Button
              type="submit"
              focusableWhenDisabled={isLive}
              disabled={!isLive || isBusy}
              className={panelMain}
            >
              {correction.isBusy ? t("saving") : label}
            </Button>
          </>
        )}
      </PanelFoot>
    </form>
  );
}

/**
 * The way back from the question. "Delete" went when it was asked, so the keyboard starts from
 * the answer that costs nothing, and goes back to "Delete" with it.
 */
function KeepIt({ onClick }: { onClick: () => void }) {
  const t = useTranslations("quotes");
  const button = useHandsOnFocus<HTMLButtonElement>((gone) => {
    const form = gone.form;

    return () => form?.querySelector<HTMLElement>("[data-delete]");
  });

  return (
    <button ref={button} autoFocus type="button" className={panelAside} onClick={onClick}>
      {t("deleteCancel")}
    </button>
  );
}
