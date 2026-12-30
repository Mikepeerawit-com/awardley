"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** How far down each visit was read, for as long as this tab is open. */
const readTo = new Map<string, number>();

const address = () => window.location.pathname + window.location.search;

/** The browser's own name for the step of the tab's history the reader stands on. */
const step = () =>
  (window as { navigation?: { currentEntry: { key: string } | null } }).navigation?.currentEntry
    ?.key;

/**
 * Which step that is: one list opened twice is two of them.
 * A browser too old to name its steps is told them apart by address alone.
 */
const visit = () => step() ?? address();

/** The visit the page on screen was last drawn for. */
let drawnFor: string | null = null;

/** Whether nothing was pressed since then, so that what comes next is Back or Forward. */
let unpressed = false;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => (unpressed = true));
  // Anything pressed after that is a new step forward, and a new page starts at its top.
  for (const event of ["click", "submit"]) {
    window.addEventListener(event, () => (unpressed = false), { capture: true });
  }
}

/**
 * Whether the page now drawn was reached with Back or Forward. A named step that was read
 * before says so itself: the router may draw a page before `popstate` is heard here.
 */
const returning = () =>
  step() !== undefined && readTo.has(visit()) ? visit() !== drawnFor : unpressed;

/**
 * The box a page scrolls in on a computer, which **puts the reader back where they were**
 * when they come back to it.
 *
 * A browser does that by itself for a page that scrolls as a whole, and does nothing for one
 * that scrolls inside a panel. Without this, reading the fortieth client request in a list
 * and pressing Back would land at the first. On a phone the page scrolls as a whole, this
 * box never does, and the browser's own behaviour is what a reader gets.
 *
 * **A filter changes the address and leaves this box on screen**, with other rows in it. So a
 * page is what was last drawn in the box (`children`) and not the box: each is a visit of its
 * own. The address alone does not say it, because on Back the router changes that first and
 * draws the rows after.
 */
export function Scroller({
  keeps,
  className,
  children,
}: {
  keeps: boolean;
  className: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = box.current;

    if (element === null || !keeps) return;

    const drawnAt = address();

    // Back changes the address before the page it leads to is drawn, and until then this is
    // still the page being left: its position is not the other one's.
    const isHere = () => address() === drawnAt;

    const remember = () => {
      if (isHere()) readTo.set(visit(), element.scrollTop);
    };
    const arrive = () => {
      if (returning()) element.scrollTop = readTo.get(visit()) ?? 0;

      drawnFor = visit();
      unpressed = true;
      // A filter pressed half way down leaves the reader there, and no scroll says so.
      remember();
    };
    // Two steps back can lead to the address already on screen, and then nothing is drawn
    // again. A link to a part of the page says `popstate` too, with no state, and goes there.
    const onPopState = (event: PopStateEvent) => {
      if (event.state !== null && isHere()) arrive();
    };

    arrive();

    element.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("popstate", onPopState);

    return () => {
      element.removeEventListener("scroll", remember);
      window.removeEventListener("popstate", onPopState);
    };
  }, [keeps, children]);

  return (
    // `relative`, so that words drawn for a screen reader alone (`sr-only` is `absolute`)
    // stay inside this box instead of making the window as long as the page.
    <div ref={box} className={`relative ${className}`}>
      {children}
    </div>
  );
}
