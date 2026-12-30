"use client";

import { Popover } from "@base-ui/react/popover";
import { Ellipsis } from "lucide-react";
import { useActionState, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";

import { Button } from "@/components/ui/button";
import { whileBusy } from "@/components/ui/keeps-focus";
import { cn } from "@/lib/utils";

/**
 * **What opens over the page of a client request**: a menu behind "···", the people of an
 * Item, the price sheet. One surface and one way to close it (Escape, or a press outside).
 *
 * With `sheet` it comes up from the bottom of a phone instead, where a thumb is and where a
 * list of names has the width of the screen.
 */
export function Pop({
  open,
  onOpenChange,
  trigger,
  label,
  anchor,
  align = "end",
  sheet = false,
  className,
  popupRef,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  label: string;
  /** What it stands under, where that is not the control that opened it. */
  anchor?: () => Element | null;
  align?: "start" | "end";
  sheet?: boolean;
  className?: string;
  popupRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const inside = useRef<HTMLDivElement>(null);

  /**
   * Asked to close while something in it is being saved, it waits for the answer: saved, it
   * closes, and refused, it stays with the sentence that says why.
   */
  function change(next: boolean) {
    const saving = inside.current?.querySelector('[aria-disabled="true"]') ?? null;

    if (next || saving === null) return onOpenChange(next);

    requestAnimationFrame(function wait() {
      if (saving.isConnected && saving.ariaDisabled === "true") requestAnimationFrame(wait);
      else if (!inside.current?.querySelector('[role="alert"]')) onOpenChange(false);
    });
  }

  return (
    <Popover.Root open={open} onOpenChange={change}>
      {trigger}
      <Popover.Portal>
        {sheet ? <Popover.Backdrop className="bg-scrim fixed inset-0 z-50 lg:hidden" /> : null}
        <Popover.Positioner
          anchor={anchor}
          align={align}
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            "z-50",
            sheet &&
              "max-lg:!fixed max-lg:!inset-x-4 max-lg:!top-auto max-lg:!bottom-[calc(16px+env(safe-area-inset-bottom))] max-lg:!w-auto max-lg:!transform-none",
          )}
        >
          <Popover.Popup
            ref={popupRef}
            aria-label={label}
            className={cn(
              "bg-popover text-popover-foreground shadow-raised rounded-surface max-h-[var(--available-height)] min-w-50 overflow-y-auto p-1 text-sm outline-none",
              sheet && "max-lg:max-h-[70dvh] max-lg:rounded-xl max-lg:p-2",
              className,
            )}
          >
            <div ref={inside} className="contents">
              {children}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The "···" that opens a menu. */
export function MoreTrigger({ label, className }: { label: string; className?: string }) {
  return (
    <Popover.Trigger
      aria-label={label}
      className={cn(
        "text-muted-foreground lg:text-icon hover:bg-hover hover:text-foreground aria-expanded:bg-selected aria-expanded:text-foreground rounded-control inline-flex size-11 shrink-0 items-center justify-center lg:size-7",
        className,
      )}
    >
      <Ellipsis aria-hidden className="size-4" />
    </Popover.Trigger>
  );
}

export const menuRow =
  "hover:bg-hover flex min-h-11 w-full items-center gap-2 rounded-[4px] px-3 text-left whitespace-nowrap aria-disabled:text-ink-faint lg:min-h-7 lg:px-2";

type Refusable = { error?: string };
type Action<S> = (previous: S, formData: FormData) => Promise<S>;

/**
 * An action behind a menu, which closes the menu once it is saved. A refusal keeps it open:
 * the sentence that says why has to be read where the press was made.
 */
export function useMenuAction<S extends Refusable>(action: Action<S>, onSaved: () => void) {
  return useActionState(async (previous: Awaited<S>, formData: FormData) => {
    const next = await action(previous, formData);

    if (next.error === undefined) onSaved();

    return next as Awaited<S>;
  }, {} as Awaited<S>);
}

/**
 * A line of a menu for an act that may cost the Owner the price they chose. The database
 * refuses that act until it is told the loss is meant, so the line asks first, and asks only
 * then: every other price is ruled out or deleted with the one press, as it always was.
 */
export function RiskyMenuAction<S extends Refusable>({
  action,
  fields,
  costsTheChoice,
  onSaved,
  danger = false,
  words,
  problem,
}: {
  action: Action<S>;
  fields: Record<string, string>;
  costsTheChoice: boolean;
  onSaved: () => void;
  danger?: boolean;
  words: { do: string; doing: string; ask: string; why: string; confirm: string; keep: string };
  /** Any other refusal, in its own words. */
  problem: (error: S["error"]) => ReactNode;
}) {
  const [state, formAction, isPending] = useMenuAction(action, onSaved);
  const [asking, setAsking] = useState(false);
  const refused = state.error === "clears_selection";
  const hidden = Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));

  if (asking || refused) {
    return (
      // Asked once, it goes on asking until it is saved: a refusal is read beside the question.
      <form
        action={formAction}
        onSubmit={() => setAsking(true)}
        className="flex max-w-80 flex-col gap-3 p-3 lg:max-w-70 lg:p-2"
      >
        {hidden}
        <input type="hidden" name="clearingSelection" value="true" />
        <p role="alert" className="flex flex-col gap-1 break-words">
          <span className="font-medium">{words.ask}</span>
          <span className="text-muted-foreground">{words.why}</span>
        </p>
        {/* Refused again, and for another reason than the one just asked about. */}
        {refused || isPending ? null : problem(state.error)}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="destructive" focusableWhenDisabled disabled={isPending}>
            {isPending ? words.doing : words.confirm}
          </Button>
          {isPending ? null : (
            // The line pressed has gone, and the keyboard goes on from the answer that costs nothing.
            <Button autoFocus type="button" variant="ghost" onClick={onSaved}>
              {words.keep}
            </Button>
          )}
        </div>
      </form>
    );
  }

  return (
    <form action={formAction}>
      {hidden}
      <button
        type={costsTheChoice ? "button" : "submit"}
        className={cn(menuRow, danger && "text-destructive")}
        {...whileBusy(isPending)}
        {...(costsTheChoice ? { onClick: () => setAsking(true) } : {})}
      >
        {isPending ? words.doing : words.do}
      </button>
      {problem(state.error)}
    </form>
  );
}
