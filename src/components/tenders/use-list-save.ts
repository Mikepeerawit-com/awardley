"use client";

import { startTransition, useActionState, useRef } from "react";
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";

import type { TenderFormState } from "@/app/actions/tenders";
import type { ItemList } from "@/components/tenders/use-item-list";
import { listField } from "@/lib/tenders/tender-form";

type SaveAction = (previous: TenderFormState, formData: FormData) => Promise<TenderFormState>;

const initialState: TenderFormState = {};

/**
 * Posting a confirmed list, and keeping it on screen when that does not work. A lost
 * signal rejects the action, and a rejection would replace the screen and every correction
 * on it; so it is caught and said like a refusal. A redirect rejects too, and is let by.
 *
 * With no answer the list may have been saved already, and saving it again
 * would record it twice. `unanswered` is the sentence that says where to look first.
 */
export function useListSave(
  action: SaveAction,
  list: ItemList,
  unanswered: "connection_lost" | "connection_lost_adding",
) {
  const [state, post, isPending] = useActionState(
    async (previous: TenderFormState, formData: FormData): Promise<TenderFormState> => {
      let result: TenderFormState;

      try {
        result = await action(previous, formData);
      } catch (error) {
        unstable_rethrow(error);

        return { error: serverAnswered(error) ? "failed" : unanswered };
      }

      if (result.takenCodes) list.markTaken(result.takenCodes);
      if (result.added !== undefined) list.clear();

      return result;
    },
    initialState,
  );

  const focusedAtSave = useRef<Element | null>(null);

  function save(fields: Record<string, string>) {
    focusedAtSave.current = document.activeElement;

    const formData = new FormData();

    for (const [name, value] of Object.entries(fields)) formData.set(name, value);

    formData.set(listField, JSON.stringify(list.lines));
    startTransition(() => post(formData));
  }

  return { state, save, isPending, focusedAtSave };
}

/** Next puts a digest on what the action threw, and names an action the server no longer has. */
function serverAnswered(error: unknown): boolean {
  return (
    unstable_isUnrecognizedActionError(error) || (error instanceof Error && "digest" in error)
  );
}
