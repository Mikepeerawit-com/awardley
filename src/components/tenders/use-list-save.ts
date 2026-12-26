"use client";

import { startTransition, useActionState } from "react";
import { unstable_rethrow } from "next/navigation";

import type { TenderFormState } from "@/app/actions/tenders";
import type { ItemList } from "@/components/tenders/use-item-list";
import { listField } from "@/lib/tenders/tender-form";

type SaveAction = (previous: TenderFormState, formData: FormData) => Promise<TenderFormState>;

const initialState: TenderFormState = {};

/**
 * Posting a confirmed list, and keeping it on screen when that does not work. A lost
 * signal rejects the action, and a rejection would replace the screen and every correction
 * on it; so it is caught and said like a refusal. A redirect rejects too, and is let by.
 */
export function useListSave(action: SaveAction, list: ItemList) {
  const [state, post, isPending] = useActionState(
    async (previous: TenderFormState, formData: FormData): Promise<TenderFormState> => {
      let result: TenderFormState;

      try {
        result = await action(previous, formData);
      } catch (error) {
        unstable_rethrow(error);

        return { error: "failed" };
      }

      if (result.takenCodes) list.markTaken(result.takenCodes);
      if (result.added !== undefined) list.clear();

      return result;
    },
    initialState,
  );

  function save(fields: Record<string, string>) {
    const formData = new FormData();

    for (const [name, value] of Object.entries(fields)) formData.set(name, value);

    formData.set(listField, JSON.stringify(list.lines));
    startTransition(() => post(formData));
  }

  return { state, save, isPending };
}
