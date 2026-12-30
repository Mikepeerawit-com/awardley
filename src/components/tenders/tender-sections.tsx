"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";

/**
 * The way around a screen too long to scroll: one link per part, pinned to the top.
 *
 * **Why this exists, measured.** The Tender detail is the longest screen in the app by a
 * wide margin — 4786px at 390px, against 1100px for the tender list and 844px for My
 * work — and it is the screen a reader arrives at with a *specific* question: which quote
 * do I pick for the second Item, or when did this go out, or who is on it. Before this
 * there was one way to answer any of them, and it was to thumb past everything else.
 *
 * **The links are the section headings, not a second set of names for them.** Each entry
 * carries the message key its {@link Section} draws, so a part of the screen cannot end
 * up called one thing on the bar and another on the heading it leads to — the failure
 * one list of names exists to prevent, and the thing
 * `CONTEXT.md` exists to prevent. Renaming a section renames its link, with nothing here
 * to keep in step.
 *
 * **Which sections exist is the page's answer, not this component's.** The Outcome panel
 * is the Owner's alone (ADR-0020) and the unassigned pictures are drawn only when there
 * are some, so a bar that assumed the full set would link to two anchors that are not on
 * the page for most readers. It is handed the list it is to draw.
 *
 * **A `Fold` is never in that list**, and the one-line rule is: a jump link is worth a row
 * of the screen only where there is a scroll to save, and there is none to save on a bar
 * that is 44px whether it is open or shut. `density.layout.test.tsx` put a number on the
 * alternative — listing the two folds took the Assignee's Tender detail from 8 control
 * rows to 10 in `en` — which is a navigation control added to a screen with no distance in
 * it. That is also what the guard below is really enforcing: with only the Sections
 * counted, the Owner's 4786px screen has two or three and gets a bar, and the Assignee's
 * 1932px screen has one and does not.
 *
 * **`sticky` and not `fixed`**: sticky keeps its own slot in the document, so nothing below
 * has to reserve room for it. On a phone it stops under the page's own top line, which
 * stays too; on a computer that line is outside the box that scrolls, so it stops at the
 * box's edge: `-top-5` takes back the box's own `pt-5`, which `sticky` counts from.
 *
 * **It stays inside the region rather than bleeding to the panel's edge** (ADR-0022),
 * which is what keeps it no wider than the element containing it.
 *
 * **`flex-wrap`, so that the one-row guard can fail.** A bar that cannot wrap holds
 * itself on one line whatever it is given and pushes the page sideways instead, which is
 * a different fault caught by a different assertion. Allowed to wrap, a set that has
 * outgrown 390px gets taller — which is what `screens.layout.test.tsx` measures.
 *
 * **It says how tall it is**, as `--links-height`, and each {@link Section} keeps that much
 * free above its heading. An Owner's four links are one row, two or three by the width and
 * the language, so any height written down here would hide a heading somewhere.
 *
 * **A plain `<a>`, deliberately.** These are same-document fragments and `next/link`
 * would route them, which on a dynamic screen means a server round trip to arrive at a
 * place already on screen. The browser's own anchor scroll is instant, works before
 * hydration, and honours `prefers-reduced-motion` because nothing here sets
 * `scroll-behavior: smooth` — the global rule in `globals.css` would strip it anyway.
 *
 * Each link clears the 44px floor as a stated `min-h-11`/`min-w-11` rather than through
 * padding, because these labels are two Han glyphs in `zh-Hans` and two or three words in
 * `en`: a target sized by its text clears the floor in one language and misses it in the
 * other.
 */
export function TenderSections({ sections }: { sections: TenderSectionLink[] }) {
  const t = useTranslations();
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    const page = document.documentElement.style;
    const element = bar.current;

    if (element === null) return;

    const watch = new ResizeObserver(() =>
      page.setProperty("--links-height", `${element.offsetHeight}px`),
    );

    watch.observe(element);

    return () => {
      watch.disconnect();
      page.removeProperty("--links-height");
    };
  }, []);

  // One link is not a way around a screen, it is a label for the only place you can be.
  // Two is the point at which jumping beats scrolling.
  if (sections.length < 2) return null;

  return (
    <nav
      ref={bar}
      aria-label={t("tenders.sections.jump")}
      className="bg-background border-hairline-soft top-top sticky z-20 flex min-w-0 flex-wrap items-center border-b py-1 lg:-top-5 lg:gap-1"
    >
      {sections.map((section) => (
        <a
          key={section.id}
          href={`#${section.id}`}
          className="text-muted-foreground hover:bg-hover hover:text-foreground inline-flex min-h-11 lg:min-h-8 min-w-11 lg:min-w-8 items-center justify-center rounded-control px-1.5 text-xs font-medium first:-ml-1.5 lg:px-2 lg:first:-ml-2 break-words transition-colors"
        >
          {t(section.label)}
        </a>
      ))}
    </nav>
  );
}

/**
 * One part of the Tender detail: the anchor it sits on, and the key that names it.
 *
 * The key rather than the string, so the bar and the heading read the same message and
 * the page composing both hands each of them the same entry.
 */
export type TenderSectionLink = {
  id: string;
  label: string;
};
