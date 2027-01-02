import type { CSSProperties, ReactNode } from "react";

import { Scroller } from "@/components/frame/scroller";

/**
 * How wide the **measure** is on this screen — the narrower column that form fields and
 * prose sit in, inside the region.
 *
 * A length rather than a Tailwind class, because it is set once per screen and read by
 * every {@link Measure} inside it through a custom property; a class can only cap the
 * element it is written on. The two values are the two the app really uses:
 *
 * - `48rem` — **768px**, a line of prose and the column the forms are laid out in. It is
 *   also the width the Assignee's screens were composed at before ADR-0022, so the quote
 *   form is unchanged rather than merely unbroken.
 * - `42rem` — **672px**, for a screen that is a short form and nothing else. The three
 *   Org Admin screens are the ones that are.
 *
 * They are caps, not widths: on a phone the measure is the whole column, which is why one
 * design carries both devices rather than two.
 */
export type MeasureWidth = "48rem" | "42rem";

/**
 * What is under a page's own top line: a padded box, and **the region** within it, one
 * column on every page behind the login.
 *
 * Split out from `Screen` because `ScreenSkeleton` and `ScreenError` stand in for a page and
 * have their top line drawn by `(app)/loading.tsx` and `(app)/error.tsx`.
 *
 * **The width is not the seam, the measure is** (ADR-0022): the region is the same on every
 * page and is stated here alone, and what a page varies is how wide its prose and its fields
 * may be.
 *
 * **On a computer this is what scrolls** (ADR-0045). The side menu and the top line stay
 * where they are and the page moves inside its panel. The text begins 48px in from the
 * panel's edge, which is the column every page's words stand on.
 *
 * **`flush` is a page made of rows** (ADR-0045): its lines and its bands run from one edge of
 * the panel to the other, so the page has no padding and each part holds its words on that
 * same column itself.
 *
 * **The rhythm between the region's children is `gap-landmark`, and no page sets its own**
 * (#154): every one of them is a landmark in the accessibility tree. The bottom of the page
 * is a landmark distance too.
 */
export function ScreenBody({
  measure = "48rem",
  standIn = false,
  flush = false,
  fill = false,
  children,
}: {
  measure?: MeasureWidth;
  /** Drawn in place of a page that has not arrived, so it has no place of its own to keep. */
  standIn?: boolean;
  flush?: boolean;
  /** As tall as the panel at least, for a foot that stands at the end of it. */
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <Scroller
      keeps={!standIn}
      className={`flex flex-1 flex-col pb-landmark lg:min-h-0 lg:overflow-auto ${
        flush ? "" : "p-4 lg:px-12 lg:pt-5"
      } ${fill ? "lg:pb-0" : ""}`}
    >
      <main
        style={{ "--measure": measure } as CSSProperties}
        className={`flex w-full flex-col ${flush ? "" : "max-w-7xl gap-landmark"} ${fill ? "flex-1" : ""}`}
      >
        {children}
      </main>
    </Scroller>
  );
}

/**
 * The narrower column inside the region, for the things nobody wants a monitor's width of.
 *
 * Prose and form fields, and only those. Headings, lists, tables and sub-navigation span
 * the region — they are scanned rather than read along, and a table narrowed to a line of
 * prose is a table with columns taken off it. A text input is the clearest case in the
 * other direction: one grown to 1280px is a metre of tracking to type a client's name into
 * (#129, story 4).
 *
 * **Its default rhythm is the group step** (#154): what usually sits in a measure is two
 * or three blocks about different things — a Language card and an Appearance card, a form
 * and the sentence that qualifies it — and 24px is the distance the scale gives that
 * boundary. It was `gap-4`, the same 16px two fields of one form sat at, which is why a
 * screen made of cards read as one column of them. A caller that is laying out something
 * else still says so, the way `ScreenHeader` does.
 *
 * **It reads the screen's measure rather than taking one.** The width comes from
 * `--measure`, set once by {@link ScreenBody} and inherited, so a screen has a single
 * answer no matter how many of these it draws. Handing each one its own width is what
 * would let a header and the form beneath it disagree — and `48rem` is the fallback for
 * the one place with no `ScreenBody` above it, the signed-out screens' own `main`.
 *
 * **`data-measure` is the seam the layout suite measures**, and it is on the element for
 * that reason. There is no role, no tag and no accessible name that says "this is the
 * column the prose is in" — it is a layout fact and nothing else — so the alternative is a
 * class-name selector, which is the implementation rather than the thing, or sampling
 * widths and guessing which was meant.
 */
export function Measure({
  className = "flex flex-col gap-group",
  children,
}: {
  /**
   * How the column lays its own children out. The cap is this component's; everything
   * else about the block is the caller's, the way it was before it was wrapped.
   */
  className?: string;
  children: ReactNode;
}) {
  return (
    <div data-measure className={`w-full max-w-[var(--measure,48rem)] ${className}`}>
      {children}
    </div>
  );
}
