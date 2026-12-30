"use client";

import { startTransition, useActionState, type FormEvent } from "react";

import type { QuoteFormState } from "@/app/actions/quotes";
import { lostReply } from "@/lib/lost-reply";
import type { QuoteProblem } from "@/lib/quotes/quotes";

/** What a press in the panel does, for the sentence about one that got no answer. */
export type QuoteAct = "adding" | "correcting" | "deleting" | "noSupplier" | "takingBack";

/** What the server refused, or `offline`: known before anything is sent, so nothing was saved. */
export type SaveProblem = QuoteProblem | "offline";

export type SaveState = Omit<QuoteFormState, "error"> & {
  error?: SaveProblem;
  /**
   * A press went out and got no answer: it may have worked. Kept beside what the presses after
   * it are told, because none of that says how the first one ended.
   */
  unanswered?: QuoteAct;
  /** It worked and the panel is closing, so its button is not one to press again. */
  closes?: boolean;
};

/**
 * Posting a form of a panel, and keeping what was typed in it when that does not work.
 *
 * React empties a form after every action it runs from `action`, a refused one included. This
 * one is run from `onSubmit`, so nothing typed is touched whatever the answer is. A lost signal
 * makes the action throw, and that would replace the panel and the price in it, so it is caught
 * and said like a refusal.
 *
 * The form has no `action`, because React would keep a press on one until the page can answer it
 * and send it then, after whatever was pressed since. Its button is switched off until that
 * moment instead (`useIsLive`).
 */
export function useQuoteSave(
  act: QuoteAct,
  save: (formData: FormData) => Promise<SaveState>,
) {
  const [state, post, isPending] = useActionState(
    async ({ unanswered }: SaveState, formData: FormData): Promise<SaveState> => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return { error: "offline", unanswered };
      }

      try {
        const answer = await save(formData);

        // Asked whether the choice may go with it, the price is there to be deleted.
        return answer.error === undefined || answer.error === "clears_selection"
          ? answer
          : { ...answer, unanswered };
      } catch (error) {
        return lostReply(error) === "failed" ? { error: "failed", unanswered } : { unanswered: act };
      }
    },
    {},
  );

  const isBusy = isPending || state.closes === true;

  function send(formData: FormData) {
    if (!isBusy) startTransition(() => post(formData));
  }

  return {
    state,
    isBusy,
    form: {
      onSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        send(new FormData(event.currentTarget));
      },
    },
    /** The same for an act that is one press and no form. */
    press(fields: Record<string, string>) {
      const formData = new FormData();

      for (const [name, value] of Object.entries(fields)) formData.set(name, value);

      send(formData);
    },
  };
}
