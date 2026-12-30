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
  children,
}: {
  top: Top;
  measure?: MeasureWidth;
  children: ReactNode;
}) {
  return (
    <>
      <TopLine top={top} />
      <ScreenBody measure={measure}>{children}</ScreenBody>
    </>
  );
}
