"use client";

import { useTranslations } from "next-intl";

import { clearNoSupplierFoundAction, recordNoSupplierFoundAction } from "@/app/actions/quotes";
import { announce } from "@/components/frame/announcer";
import {
  PanelBody,
  PanelFoot,
  panelAside,
  panelMain,
  usePanelClose,
} from "@/components/panel/panel";
import { Field } from "@/components/quotes/quote-fields";
import { SaveRefusal } from "@/components/quotes/save-refusal";
import { useQuoteSave } from "@/components/quotes/use-quote-save";
import { Button } from "@/components/ui/button";
import { useHandsOnFocus, whileBusy } from "@/components/ui/keeps-focus";
import { Textarea } from "@/components/ui/textarea";

/**
 * "No supplier found": the other answer to the same question, and the panel's other face.
 *
 * It is *not* silence. An Item nobody has touched and an Item somebody has already given up on
 * mean opposite things when deciding whether to Bid at all, and recording it is how somebody
 * stops the app asking them for a price that is not to be had.
 *
 * It is per person and never per Item, and the panel says so: one of them finding nobody is a
 * fact about their suppliers, not a verdict on the Item (ADR-0004).
 */
export function NoSupplierFoundForm({
  tenderId,
  tenderItemId,
  reportingCurrency,
  about,
  note,
  onNote,
  onInstead,
  staysOpen,
}: {
  tenderId: string;
  tenderItemId: string;
  reportingCurrency: string;
  /** What the answer is about, at the top of the panel. */
  about?: React.ReactNode;
  /** What is typed so far, kept by the panel so that a look at the other face loses none of it. */
  note: string;
  onNote: (note: string) => void;
  /** Back to the price, with whatever was typed there. */
  onInstead: () => void;
  /**
   * Photos are held for the price: the answer is saved, and the panel goes back to them. Asked
   * when the answer comes, because one may have arrived from the camera meanwhile.
   */
  staysOpen: () => boolean;
}) {
  const t = useTranslations("quotes.noSupplier");
  const close = usePanelClose();
  const { state, isBusy, form } = useQuoteSave("noSupplier", async (formData) => {
    const answer = await recordNoSupplierFoundAction({}, formData);

    if (answer.error !== undefined) return answer;

    announce(t("saved"));

    if (staysOpen()) {
      onInstead();

      return {};
    }

    close();

    return { closes: true };
  });

  return (
    <form {...form} className="flex min-h-0 flex-1 flex-col">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="tenderItemId" value={tenderItemId} />

      <PanelBody>
        {about}
        <Field id="noSupplierNote" label={t("note")}>
          <Textarea
            id="noSupplierNote"
            name="note"
            rows={3}
            data-first
            value={note}
            onChange={(event) => onNote(event.currentTarget.value)}
          />
        </Field>
        <p className="text-muted-foreground mt-3 text-sm break-words">{t("hint")}</p>
        {isBusy ? null : (
          <SaveRefusal
            state={state}
            tenderId={tenderId}
            tenderItemId={tenderItemId}
            reportingCurrency={reportingCurrency}
          />
        )}
      </PanelBody>

      <PanelFoot>
        <button
          type="button"
          className={panelAside}
          {...whileBusy(isBusy)}
          onClick={() => (isBusy ? undefined : onInstead())}
        >
          {t("instead")}
        </button>
        <Button type="submit" focusableWhenDisabled disabled={isBusy} className={panelMain}>
          {isBusy ? t("recording") : t("record")}
        </Button>
      </PanelFoot>
    </form>
  );
}

/**
 * Taking it back without a price to show for it yet: a supplier rings back, or somebody thinks
 * of one more to try. Saving a price takes it back too, on the server.
 */
export function FoundOneAside({
  tenderId,
  tenderItemId,
  reportingCurrency,
  isSaving,
}: {
  tenderId: string;
  tenderItemId: string;
  reportingCurrency: string;
  /** A price is being saved, which takes the answer back by itself. */
  isSaving: boolean;
}) {
  const t = useTranslations("quotes.noSupplier");
  const { state, isBusy, press } = useQuoteSave("takingBack", (formData) =>
    clearNoSupplierFoundAction({}, formData),
  );
  // Taken back, "No supplier found" stands here again.
  const taken = useHandsOnFocus<HTMLDivElement>((gone) => {
    const foot = gone.parentElement;

    return () => foot?.querySelector("button");
  });

  return (
    <div ref={taken} className="flex min-w-0 flex-col items-center lg:items-start">
      <button
        type="button"
        className={panelAside}
        {...whileBusy(isBusy || isSaving)}
        onClick={() => (isSaving ? undefined : press({ tenderId, tenderItemId }))}
      >
        {isBusy ? t("clearing") : t("clear")}
      </button>
      {isBusy ? null : (
        <SaveRefusal
          state={state}
          tenderId={tenderId}
          tenderItemId={tenderItemId}
          reportingCurrency={reportingCurrency}
        />
      )}
    </div>
  );
}
