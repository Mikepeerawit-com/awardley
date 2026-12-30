import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * **A few choices of which exactly one is chosen**, drawn as one control: the language, the
 * light and dark setting (ADR-0045). The chosen one is raised out of the strip rather than
 * filled in the accent, because it says where a setting stands and is not something to press.
 *
 * Every choice is 44px tall under a thumb, which is why the strip round them is 48px.
 */
export function Segmented({
  label,
  size = "default",
  children,
}: {
  label: string;
  /** `sm` is the one in the account menu, which is only ever reached with a pointer. */
  size?: "default" | "sm";
  children: ReactNode;
}) {
  return (
    <nav
      aria-label={label}
      className={cn(
        "bg-field inline-flex max-w-full rounded-control p-0.5",
        size === "sm" ? "h-7" : "h-12 lg:h-8",
      )}
    >
      {children}
    </nav>
  );
}

/**
 * `busy` is the time a choice is being saved, in which none of them can be pressed.
 *
 * **It is said and refused here, and never `disabled`**: a browser takes the keyboard off a
 * button the moment it is disabled, so whoever chose with Enter would be put back at the top
 * of the page, or out of the menu they were in.
 */
export function Segment({
  chosen,
  busy,
  size = "default",
  className,
  onClick,
  ...props
}: {
  chosen: boolean;
  busy: boolean;
  size?: "default" | "sm";
} & Omit<ComponentProps<"button">, "disabled">) {
  return (
    <button
      type="button"
      aria-current={chosen}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onClick}
      className={cn(
        "inline-flex h-full min-w-11 items-center justify-center gap-1.5 rounded-[6px] border border-transparent px-3 whitespace-nowrap transition-colors aria-disabled:pointer-events-none lg:min-w-0 lg:rounded-[4px]",
        size === "sm" ? "px-2 text-xs" : "text-sm lg:px-2.5",
        chosen
          ? "border-key-line bg-[var(--seg-on)] text-foreground shadow-key"
          : "text-muted-foreground hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
