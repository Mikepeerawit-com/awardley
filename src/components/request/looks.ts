/*
 * The looks several parts of a client request's page share. In a file of their own because a
 * part drawn on the server cannot read a string out of a file marked "use client".
 */

/**
 * **The one key a row has**: small on a computer, and on a phone 28 px to look at and 44 px
 * to press, because two lines of a row are not three.
 */
export const rowKey =
  "text-foreground relative h-7 px-3 text-[13px] after:absolute after:inset-x-0 after:-inset-y-[9px] lg:h-6 lg:px-2 lg:text-xs lg:after:hidden";

/** "Remove" at the end of a line: quiet until pointed at. */
export const quietKey =
  "text-ink-faint hover:text-destructive aria-disabled:text-ink-faint rounded-control flex min-h-11 min-w-11 items-center justify-end text-xs lg:min-h-6 lg:min-w-0";

/** "+ Add …" under a list. */
export const addKey =
  "text-ink-faint hover:text-muted-foreground rounded-control flex h-11 w-fit items-center gap-2 pr-2 lg:h-7";
