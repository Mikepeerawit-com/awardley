"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Measure, ScreenBody } from "@/components/ui/screen-body";

/**
 * What a screen behind the login shows when it threw instead of rendering.
 *
 * The app had no `error.tsx` anywhere (#57), which is the difference between a query that
 * failed and a blank white page. Blank is the worst of the two: there is nothing on it to
 * act on and nothing to report, so the person holding the phone reloads, gets the same
 * nothing, and concludes the app is broken rather than that one fetch was.
 *
 * Split out of `(app)/error.tsx` for the same reason `ScreenSkeleton` is split out of
 * `(app)/loading.tsx`: the route file is a Next convention with a fixed signature, and a
 * plain component beside `ScreenHeader` is what the layout project can render at 390×844.
 *
 * **No `console.error`, deliberately**, though the Next docs' example has one. An error
 * thrown in a Server Component reaches the client already stripped to a generic message
 * plus a digest — the real one is in the server log under that same digest — so logging
 * it again would print nothing new, into a console that nobody can open inside the WeCom
 * webview this is read in. The digest is on the screen instead, where it can be quoted.
 *
 * It composes {@link ScreenBody} rather than `Screen`, because `(app)/error.tsx` draws the
 * top line above this: that is where the screen's heading is. The menu and the bar at the
 * bottom are the layout's and are still there, which is the way out.
 */
export function ScreenError({
  digest,
  retry,
}: {
  /** Next's hash of the thrown error, matching the server log. Absent on client errors. */
  digest?: string;
  /** Re-fetch and re-render the segment. Next's own prop, passed straight through. */
  retry: () => void;
}) {
  const t = useTranslations("app.error");

  return (
    <ScreenBody standIn>
      <Measure className="flex flex-col items-start gap-4">
        <p role="alert" className="text-muted-foreground break-words">
          {t("explain")}
        </p>
        {digest ? (
          <p className="text-ink-faint text-xs break-all">{t("reference", { digest })}</p>
        ) : null}
        <Button onClick={() => retry()}>{t("retry")}</Button>
      </Measure>
    </ScreenBody>
  );
}
