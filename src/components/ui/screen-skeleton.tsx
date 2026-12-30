import { useTranslations } from "next-intl";

import { ScreenBody } from "@/components/ui/screen-body";

/**
 * What a screen behind the login looks like while it is still being fetched.
 *
 * There was no `loading.tsx` anywhere in the app, and without one a route segment has no
 * Suspense boundary — so nothing streamed and the browser held the *previous* screen
 * until every query for the next one had resolved (#57). Inside the WeCom webview on
 * mobile data that is indistinguishable from a tap that did nothing, which is what the
 * #48 hand-check reported: *"maybe something should show when there's a loading state, so
 * the user can know that the web is still working"*.
 *
 * **Bars where rows will be, and no box round them.** A page behind the login is a list or a
 * form standing straight on the panel, so that is the shape to hold open. Nobody knows which
 * page is coming: `loading.tsx` is one file above every route under `(app)`.
 *
 * The top line is absent *from here* but not from the fallback: it says where the reader is,
 * so a page being replaced takes its own with it, and `(app)/loading.tsx` draws one above
 * this. That is why this composes {@link ScreenBody} rather than `Screen`.
 */
export function ScreenSkeleton() {
  const t = useTranslations("app");

  return (
    <ScreenBody standIn>
      {/* The only thing here with anything to say. Everything below is shape. */}
      <p role="status" className="sr-only">
        {t("loading")}
      </p>

      <div aria-hidden className="contents">
        <div className="divide-hairline-soft flex flex-col divide-y">
          {[0, 1, 2, 3, 4].map((row) => (
            <div key={row} className="flex flex-col gap-2 py-4 lg:py-3">
              <Bar className="h-4 w-2/3" />
              <Bar className="h-3 w-1/3" />
            </div>
          ))}
        </div>
      </div>
    </ScreenBody>
  );
}

/**
 * One grey bar standing in for a line of text.
 *
 * It pulses, and it is the loudest motion in the app — a whole screen of things pulsing at
 * once, which is exactly the case `prefers-reduced-motion` exists for. This carried its own
 * `motion-reduce:animate-none` until #135, when the preference stopped being one
 * component's business: `globals.css` now answers it for everything, so a class here would
 * be a second place to state a rule that is already stated, and the one place a reader
 * would look to change it would be the wrong one.
 */
export function Bar({ className }: { className: string }) {
  return <span className={`bg-muted block animate-pulse rounded ${className}`} />;
}
