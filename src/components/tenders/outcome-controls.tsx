"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";

import {
  recordSubmissionAction,
  setItemOutcomeAction,
  type TenderFormState,
} from "@/app/actions/tenders";
import { useUnfoldsWhenRefused } from "@/components/ui/unfolds";
import { TenderProblemNotice } from "@/components/tenders/tender-problem";
import { Button, buttonVariants } from "@/components/ui/button";
import { useHandsOnFocus, whileBusy } from "@/components/ui/keeps-focus";
import { KeepingSelect, useKeptChoice } from "@/components/ui/keeping-select";
import { NativeSelect } from "@/components/ui/native-select";
import { orNoAnswer } from "@/lib/lost-reply";
import { itemOutcomes, type ItemOutcome } from "@/lib/tenders/outcome";

/**
 * The two things a person records about how a Tender ended: that the Bid went out, and
 * what each Item came to.
 *
 * Both are facts rather than plans, and both are revisable. Nothing here confirms
 * anything before writing it — a wrong Outcome is corrected by picking another, and a
 * submission recorded in error is taken back from the page's own menu.
 */

const initialState: TenderFormState = {};

/** "The Bid went out." One button, and the date it stamps comes from the server. */
export function RecordSubmissionButton({
  tenderId,
  variant = "default",
}: {
  tenderId: string;
  /** Outlined where the page's filled button is another one. */
  variant?: "default" | "outline";
}) {
  const t = useTranslations("tenders.outcome");
  const [state, formAction, isPending] = useActionState(
    orNoAnswer(recordSubmissionAction),
    {},
  );
  // Sent, it gives way to the next step's own button, and the keyboard goes on from there.
  const form = useHandsOnFocus<HTMLFormElement>((gone) => {
    const step = gone.closest("section");

    return () => step?.querySelector<HTMLElement>("a, button");
  });

  return (
    <form ref={form} action={formAction} className="flex flex-col items-start gap-1">
      <input type="hidden" name="tenderId" value={tenderId} />

      <Button type="submit" variant={variant} focusableWhenDisabled disabled={isPending}>
        {t(isPending ? "recording" : "record")}
      </Button>

      <TenderProblemNotice error={state.error} />
    </form>
  );
}

/**
 * How one Item ended, as a picker that saves itself.
 *
 * The four stored values and "not decided yet", and nothing else: `partial` is a
 * Tender-level reading of these rows and is not on offer here, because there is no row
 * for it to be written to (ADR-0001).
 *
 * Per Item, and that is the whole point — a client awarding the gloves to us and the
 * catheters to a competitor is ordinary, and one control on the Tender could not say so.
 */
export function ItemOutcomePicker({
  tenderId,
  itemId,
  productName,
  outcome,
}: {
  tenderId: string;
  itemId: string;
  productName: string;
  outcome: ItemOutcome | null;
}) {
  const t = useTranslations("tenders.outcome");
  const [state, formAction, isPending] = useActionState(
    setItemOutcomeAction,
    initialState,
  );
  useUnfoldsWhenRefused(state);
  const choice = useKeptChoice(outcome ?? "", state);

  return (
    <form action={formAction} className="flex flex-col items-end gap-1.5">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="itemId" value={itemId} />

      <KeepingSelect
        as={NativeSelect}
        // Keyed on the stored Outcome, so the control is rebuilt whenever the server's
        // answer moves. React resets a form after every action, and a reset puts a
        // `<select>` back to the option it was *mounted* with — which is the Outcome as
        // it stood before the save. Rebuilding it is what makes the reset land on the new
        // value instead of undoing it, whichever order the two arrive in. `KeepingSelect`
        // hands the keyboard to the rebuilt one. After a refusal it is what was picked.
        key={choice.value}
        name="outcome"
        aria-label={t("pick", { item: productName })}
        className="h-11 lg:h-8 w-56"
        // Never disabled for the beat the write takes: a disabled control loses the focus
        // of somebody working down the Items from the keyboard, and picking again before
        // the first save lands simply writes the second answer over it. Since #144 this is
        // the app's one answer for a `<select>` that submits itself, rather than this
        // control's alone — `ReferenceImageGallery`'s assign-to picker used to disable and
        // now agrees.
        defaultValue={choice.value}
        // Two taps rather than three. A Save beside the picker is one more thing to miss
        // on a phone, and an Outcome has no draft state worth keeping — it is either
        // right or corrected by picking again.
        onChange={choice.pick}
      >
        <option value="">{t("undecided")}</option>
        {itemOutcomes.map((value) => (
          <option key={value} value={value}>
            {t(`value.${value}`)}
          </option>
        ))}
      </KeepingSelect>

      {/* For a browser running no JavaScript, where changing a select submits nothing.
          Out of the way of everybody else, the way the price fields do it, until a choice
          is refused: it still stands there, and picking what is picked saves nothing. */}
      <button
        type="submit"
        className={state.error ? buttonVariants({ variant: "outline", size: "sm" }) : "sr-only"}
        {...whileBusy(isPending)}
      >
        {isPending ? t("saving") : t("save")}
      </button>

      <TenderProblemNotice error={state.error} />
    </form>
  );
}
