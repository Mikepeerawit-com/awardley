import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";

/**
 * **What a rejected server action means**, for a form that says it instead of being replaced by
 * the error screen, with what was typed in it.
 *
 * `failed` where the server answered and it did not work. `unanswered` where no answer came at
 * all: it may have worked, and nothing may say that it did not. A redirect rejects too, and is
 * let by.
 */
export function lostReply(error: unknown): "failed" | "unanswered" {
  unstable_rethrow(error);

  return serverAnswered(error) ? "failed" : "unanswered";
}

/** What a press gets instead of an answer. `offline` is known before anything is sent. */
export type NoAnswer = "offline" | "unanswered";

/** An action of one press, by the refusals it knows. */
export type PressAction<E> = (
  previous: { error?: E },
  formData: FormData,
) => Promise<{ error?: E }>;

/**
 * An action of one press, whose lost connection is said where it was pressed. Once one got no
 * answer, a press after it that finds no connection does not take that back: it says nothing
 * about how the first one ended.
 */
export function orNoAnswer<E extends string>(
  action: PressAction<E>,
): PressAction<E | "failed" | NoAnswer> {
  return async (previous, formData) => {
    if (navigator.onLine === false) {
      return { error: previous.error === "unanswered" ? "unanswered" : "offline" };
    }

    try {
      return await action({}, formData);
    } catch (error) {
      return { error: lostReply(error) };
    }
  };
}

/** Next puts a digest on what the action threw, and names an action the server no longer has. */
function serverAnswered(error: unknown): boolean {
  return (
    unstable_isUnrecognizedActionError(error) || (error instanceof Error && "digest" in error)
  );
}
