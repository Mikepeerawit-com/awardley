import { useActionState } from "react";

import {
  removeReferenceImageAction,
  type ReferenceImageFormState,
} from "@/app/actions/reference-images";
import { useUnfoldsWhenRefused } from "@/components/ui/unfolds";
import { lostReply } from "@/lib/lost-reply";

/** Removing a picture the client sent, whose lost connection is said where it was pressed. */
export function useRemoval() {
  const [state, formAction, isPending] = useActionState<ReferenceImageFormState, FormData>(
    (previous, formData) =>
      removeReferenceImageAction(previous, formData).catch((error: unknown) => ({
        error: lostReply(error),
      })),
    {},
  );

  useUnfoldsWhenRefused(state);

  return { state, formAction, isPending };
}
