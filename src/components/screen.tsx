import type { ReactNode } from "react";

import { TopLine, type Top } from "@/components/frame/top-line";
import { ScreenBody, type MeasureWidth } from "@/components/ui/screen-body";

/**
 * **A page behind the login: its own top line, and the page under it.** Every page draws one
 * of these inside the frame that `(app)/layout.tsx` draws round it.
 *
 * The top line is the page's rather than the layout's because it says *where the reader is*,
 * and a layout cannot see which client request the page beneath it is about.
 */
export function Screen({
  top,
  measure,
  flush,
  fill,
  children,
}: {
  top: Top;
  measure?: MeasureWidth;
  /** A page made of rows, which run from one edge of the panel to the other. */
  flush?: boolean;
  /** On a computer the page ends where the panel does, however little is on it. */
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <TopLine top={top} />
      <ScreenBody measure={measure} flush={flush} fill={fill}>
        {children}
      </ScreenBody>
    </>
  );
}
