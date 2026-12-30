"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ComponentProps,
} from "react";

/** How to open what is folded over a form, given by whatever does the folding. */
export const Unfold = createContext<(() => void) | null>(null);

/**
 * **A refusal is never left out of sight.** A field that saves on its way out is often left by
 * the very press that folds the Item it is in, and the answer comes after. A save folds nothing
 * and opens nothing; one that was refused opens what it is in again, where the reader finds
 * what they typed and the sentence that says why (ADR-0045).
 */
export function useUnfoldsWhenRefused(state: { error?: unknown }): void {
  const unfold = useContext(Unfold);

  // By the answer and not by its words: the same refusal twice is two refusals. Before the
  // sentence itself is brought into sight, which does nothing inside something shut.
  useLayoutEffect(() => {
    if (state.error) unfold?.();
  }, [state, unfold]);
}

/** A `<details>` that a refusal inside it opens again. */
export function UnfoldingDetails({ children, ...props }: ComponentProps<"details">) {
  const details = useRef<HTMLDetailsElement>(null);
  const unfold = useCallback(() => {
    if (details.current) details.current.open = true;
  }, []);

  return (
    <details ref={details} {...props}>
      <Unfold value={unfold}>{children}</Unfold>
    </details>
  );
}
