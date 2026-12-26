"use client";

import { startTransition, useActionState } from "react";
import { unstable_rethrow } from "next/navigation";

import type { TenderFormState } from "@/app/actions/tenders";
import type { ItemList } from "@/components/tenders/use-item-list";
import { listField } from "@/lib/tenders/tender-form";

type SaveAction = (previous: TenderFormState, formData: FormData) => Promise<TenderFormState>;

const initialState: TenderFormState = {};

/**
 * Posting a confirmed list, and keeping it on screen when that does not work.
 *
 * A phone that loses its signal rejects the action rather than answering it, and a
 * rejection reaches the error boundary, which replaces the screen and a list somebody has
 * spent ten minutes correcting. So it is caught here and said like any other refusal.
 * A redirect arrives as a rejection too, and that one is let through.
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

    formData.set(
      listField,
      JSON.stringify(
        list.lines.map((line) => ({
          productName: line.productName,
          description: line.description,
          quantity: line.quantity,
          unit: line.unit,
          materialCode: line.materialCode,
          clientRequestNumber: line.clientRequestNumber,
        })),
      ),
    );

    startTransition(() => post(formData));
  }

  return { state, save, isPending };
}
