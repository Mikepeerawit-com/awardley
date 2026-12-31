"use client";

import { startTransition, useActionState, type FormEvent } from "react";

import { useIsLive } from "@/components/ui/use-is-live";
import { isCalendarDate } from "@/lib/calendar-date";
import { orNoAnswer } from "@/lib/lost-reply";
import type { Submitted, SubmittedTender, TenderFormState } from "@/lib/tenders/tender-form";

/** Read the fields themselves, including typing before the scripts arrived. A refused
 * action must not reset the form, even when the answer never reached the browser. */
export function useEditSave(
  action: (previous: TenderFormState, data: FormData) => Promise<TenderFormState>,
  saved?: () => void,
) {
  const live = useIsLive();
  const send = orNoAnswer(action);
  type Answer = Awaited<ReturnType<typeof send>> & { submitted?: Submitted };
  const [state, post, pending] = useActionState(
    async (previous: Answer, data: FormData): Promise<Answer> => {
      const result = await send(previous, data);
      if (!result.error) saved?.();
      return result;
    },
    {},
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !live) return;

    const data = new FormData(event.currentTarget);
    startTransition(() => post(data));
  }

  return { state, submit, pending, live };
}

export type EditAnswer = ReturnType<typeof useEditSave>["state"];

/** The server names the check. Find the field it stopped at, in the same order. */
export function requestField(error: EditAnswer["error"], values: SubmittedTender) {
  switch (error) {
    case "deadlines_out_of_order":
      return "internalQuoteDeadline";
    case "unassignable":
      return "ownerUserId";
    case "incomplete":
      return values.clientName.trim() ? "title" : "clientName";
    case "invalid_date": {
      const dates = [
        "dateReceived",
        "internalQuoteDeadline",
        "clientSubmissionDeadline",
        "expectedDecisionDate",
      ] as const;
      return dates.find((key) => values[key] && !isCalendarDate(values[key])) ?? "dateReceived";
    }
  }
}
