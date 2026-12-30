"use client";

import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from "react";

/**
 * **A button that is saving stays under the keyboard** (ADR-0045).
 *
 * Said and refused here, and never `disabled`: a browser takes the keyboard off a button the
 * moment it is disabled, and whoever pressed it with Enter is put back at the top of the page.
 * `Button` does the same with its own `focusableWhenDisabled`.
 */
export function whileBusy(busy: boolean) {
  return {
    "aria-disabled": busy || undefined,
    onClick: busy ? (event: MouseEvent) => event.preventDefault() : undefined,
  };
}

/**
 * **What is being saved is waited for before the thing it stands in closes** (ADR-0045): a
 * refusal that came after would be read by nobody. Saved, it closes; refused, it stays with the
 * sentence that says why.
 */
export function closeOnceAnswered(inside: HTMLElement | null, close: () => void) {
  const isSaving = () => inside?.querySelector('[aria-disabled="true"]') != null;

  if (!isSaving()) return close();

  requestAnimationFrame(function wait() {
    // Gone by itself, as it is once what was typed is saved.
    if (!inside?.isConnected) return;
    if (isSaving()) requestAnimationFrame(wait);
    else if (!inside.querySelector('[role="alert"]')) close();
  });
}

/**
 * **What a press leaves behind takes the keyboard over.** Many acts end with their own button
 * gone, "Choose" once the price is chosen, and a browser then drops the keyboard altogether.
 *
 * Give the ref to something that goes when the act is done. If the keyboard was in it, `next`
 * finds where it goes on from, near the thing itself, and is asked while it is still there.
 * It is read again once the page has changed, and never takes the keyboard from somebody who
 * has already moved on.
 */
export function useHandsOnFocus<T extends HTMLElement>(
  next: (gone: T) => () => HTMLElement | null | undefined,
  /** What else belongs to it and is drawn elsewhere on the page, as a menu of it is. */
  menu?: RefObject<HTMLElement | null>,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const find = useRef(next);

  useLayoutEffect(() => {
    find.current = next;
  });

  useLayoutEffect(() => {
    const gone = ref.current;

    return () => {
      const at = document.activeElement;
      // Asked at the last moment: a menu is drawn when it is opened and not before.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      const drawn = menu?.current;

      if (gone === null || !(gone.contains(at) || drawn?.contains(at))) return;

      const from = find.current(gone);

      queueMicrotask(() => {
        const now = document.activeElement;

        if (now === null || now === document.body) from()?.focus({ preventScroll: true });
      });
    };
  }, [menu]);

  return ref;
}

const reachable =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary';

/** Tab goes round inside a dialog: `onKeyDown` of its element. */
export function keepInside(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;

  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(reachable)].filter(
    (stop) => stop.tabIndex >= 0 && (stop.checkVisibility?.() ?? true),
  );
  const from = document.activeElement;
  const [first, last] = [stops[0], stops[stops.length - 1]];

  if (event.shiftKey ? from === first || from === event.currentTarget : from === last) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}
