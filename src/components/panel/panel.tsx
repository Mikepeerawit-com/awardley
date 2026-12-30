"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  type ReactNode,
} from "react";

import { toolClass } from "@/components/frame/top-line";
import { holdPage } from "@/components/panel/opener";
import { closeOnceAnswered, keepInside } from "@/components/ui/keeps-focus";
import { cn } from "@/lib/utils";

/** How a panel is closed, which `PanelRoute` answers with the address the reader came from. */
export const PanelClose = createContext<() => void>(() => {});

export function usePanelClose() {
  return useContext(PanelClose);
}

/**
 * **A panel over the page it was opened from**, and on a phone a page of its own (ADR-0045).
 *
 * The page beneath stays where it was, out of reach until the panel is closed: with the cross,
 * with Escape, or with the browser's own Back. A press beside it does nothing, because a price
 * typed in from a phone call is easily lost that way. Closed while something in it is being
 * saved, it waits for the answer, and a refusal keeps it open.
 *
 * It is centred with `left` and not with a transform: a picture opened from inside it is
 * `fixed`, and inside a transform that would be the size of the panel.
 */
export function Panel({
  title,
  view = "",
  row,
  children,
}: {
  title: string;
  /** Which of its faces the panel shows. The keyboard goes to the first field of a new one. */
  view?: string;
  /** The row of the page that the panel is about. */
  row?: string;
  children: ReactNode;
}) {
  const t = useTranslations("app.panel");
  const leave = usePanelClose();
  const heading = useId();
  const box = useRef<HTMLElement>(null);
  const shown = useRef<string | null>(null);
  const close = useCallback(() => closeOnceAnswered(box.current, leave), [leave]);

  useEffect(
    () =>
      holdPage(() =>
        row === undefined
          ? null
          : (document.getElementById(row)?.querySelector<HTMLElement>("[aria-expanded]") ?? null),
      ),
    [row],
  );

  // On a computer the first field, ready to type in. On a phone the panel itself: a field
  // would bring the keyboard up over a page nobody has read yet. The panel too where the field is
  // out of sight, under a long brief or above where the reader had scrolled to: nobody types into
  // what they cannot see, and what they were reading stays where it is.
  //
  // Nobody is moved who is in it already: on a slow line the panel is there, and typed in, before
  // this runs. Only another view moves them, because the field they were in has gone with the last.
  useEffect(() => {
    const panel = box.current;
    const isTurned = shown.current !== null && shown.current !== view;

    shown.current = view;
    if (panel === null || (!isTurned && panel.contains(document.activeElement))) return;

    const first = [...panel.querySelectorAll<HTMLElement>("[data-first]")].find(
      (field) => field.closest("[hidden]") === null,
    );
    const isComputer = window.matchMedia?.("(min-width: 64rem)").matches ?? true;

    (isComputer && first !== undefined && isInSight(first) ? first : panel).focus({
      preventScroll: true,
    });
  }, [view]);

  useEffect(() => {
    // On the document, because nothing in the panel has the keyboard after a press beside it.
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      // A picture opened from the panel closes first, by itself.
      if (box.current?.querySelector('[role="dialog"]')) return;

      close();
    }

    document.addEventListener("keydown", escape);

    return () => document.removeEventListener("keydown", escape);
  }, [close]);

  return (
    <>
      <div aria-hidden className="bg-scrim fixed inset-0 z-50 max-lg:hidden" />
      <section
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
        tabIndex={-1}
        onKeyDown={keepInside}
        className="bg-background lg:bg-popover lg:text-popover-foreground lg:shadow-raised lg:rounded-surface fixed inset-0 z-50 flex flex-col focus-visible:outline-none lg:top-32 lg:right-auto lg:bottom-auto lg:left-[max(16px,calc(50%-220px))] lg:max-h-[calc(100%-144px)] lg:w-110 lg:max-w-[calc(100vw-32px)]"
      >
        <header className="border-hairline-soft flex h-top shrink-0 items-center gap-1 border-b pr-4 pl-1 lg:border-0 lg:pr-2 lg:pl-5">
          <h2
            id={heading}
            className="order-last min-w-0 flex-1 truncate text-base font-semibold lg:order-none lg:text-sm"
          >
            {title}
          </h2>
          <button type="button" aria-label={t("close")} className={toolClass} onClick={close}>
            <X aria-hidden className="size-5 lg:size-4" />
          </button>
        </header>
        {children}
      </section>
    </>
  );
}

/** Whether all of it is shown by the `PanelBody` it is in. What stands in the foot always is. */
function isInSight(field: HTMLElement): boolean {
  const shown = field.closest("[data-panel-body]")?.getBoundingClientRect();
  const { top, bottom } = field.getBoundingClientRect();

  return shown === undefined || (top >= shown.top && bottom <= shown.bottom);
}

/** What scrolls when the panel is longer than the window. `relative` for what is `sr-only`. */
export function PanelBody({ children }: { children: ReactNode }) {
  return (
    <div
      data-panel-body
      className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pt-4 pb-6 lg:px-5 lg:pt-1 lg:pb-3"
    >
      {children}
    </div>
  );
}

/** The one main button, and beside it (under it, on a phone) the other way out. */
export function PanelFoot({ children }: { children: ReactNode }) {
  return (
    <footer className="border-hairline-soft flex shrink-0 flex-col-reverse items-center gap-1 border-t px-4 pt-3 pb-[calc(8px+env(safe-area-inset-bottom))] lg:flex-row lg:justify-between lg:gap-4 lg:px-5 lg:pb-3">
      {children}
    </footer>
  );
}

/** What a button looks like as the main one of a panel. */
export const panelMain = "h-12 w-full text-base tabular-nums lg:ml-auto lg:h-7 lg:w-auto lg:text-sm";

/** The other way out of a panel: words, underlined because they stand beside a button. */
export const panelAside =
  "text-muted-foreground hover:text-foreground decoration-key-line rounded-control flex min-h-11 items-center px-2 text-sm underline underline-offset-3 aria-disabled:text-ink-faint lg:min-h-7 lg:px-0";

/**
 * What has to be read now, wherever the panel is scrolled to: it brings itself into sight. The
 * button that asked for it is always in sight, and what it says about may not be.
 */
export function PanelNotice({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const line = useRef<HTMLParagraphElement>(null);

  // In braces: the newest browsers answer this call with a promise, which an effect may not return.
  useEffect(() => {
    line.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  return (
    <p ref={line} role="alert" className={cn("text-sm break-words", className)}>
      {children}
    </p>
  );
}

/** Why nothing was saved, above the button that was pressed. */
export function PanelRefusal({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <PanelNotice className={cn("text-destructive mt-auto pt-4 lg:pt-3", className)}>
      {children}
    </PanelNotice>
  );
}
