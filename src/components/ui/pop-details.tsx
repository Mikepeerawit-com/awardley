"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A `<details>` whose content floats over the page. It is the browser's own, so it opens
 * before anything has loaded; what is added once it has is that a press anywhere else closes
 * it, and so does the keyboard going on to anything else, which the content would lie over.
 * Escape closes it too, and gives the keyboard back to what opened it.
 */
export function PopDetails({ className, children }: { className?: string; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const element = box.current;
    if (element === null) return;

    const outside = (event: Event) => {
      if (!element.contains(event.target as Node)) element.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !element.open) return;

      element.open = false;
      element.querySelector("summary")?.focus();
    };

    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);

    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  return (
    <details ref={box} className={className}>
      {children}
    </details>
  );
}
