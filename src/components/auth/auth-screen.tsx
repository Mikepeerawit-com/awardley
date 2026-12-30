import type { ReactNode } from "react";

import { Mark } from "@/components/frame/mark";
import { LocaleSwitcher } from "@/components/locale-switcher";

/**
 * The frame every signed-out screen sits in.
 *
 * Built for the WeCom in-app webview first, because that is where every reminder link
 * lands and there is no way out of it into Safari. That constraint is what the layout
 * is: one column, no dialogs, no client-side routing, nothing that assumes a URL bar,
 * and controls at 44px so they are hittable on a phone.
 *
 * The language switcher is here rather than only behind the login, because someone who
 * cannot read the form cannot get past it. The one screen without it is the Join page,
 * which already says everything in both languages.
 */
export function AuthScreen({
  title,
  description,
  languageSwitcher = true,
  children,
}: {
  title: ReactNode;
  description?: string;
  languageSwitcher?: boolean;
  /**
   * Optional: a signed-out screen can be a notice with nothing to fill in, as `/signup`
   * is on a deployment with no `SIGNUP_CODE`.
   */
  children?: ReactNode;
}) {
  return (
    <div className="bg-background flex flex-1 flex-col items-center px-4 pt-12 pb-8 lg:pt-32 lg:pb-12">
      <main className="flex w-full max-w-100 flex-col lg:max-w-80">
        <p className="mb-8 flex items-center gap-1.5 font-semibold">
          <Mark />
          {/* A name, the same in every language, and the Join page has none chosen yet. */}
          Awardley
        </p>
        <header>
          <h1 className="type-display break-words">{title}</h1>
          {description ? (
            <p className="text-muted-foreground mt-1 break-words">{description}</p>
          ) : null}
        </header>
        <div className="mt-6 flex flex-col gap-field">{children}</div>
        {languageSwitcher ? (
          <footer className="mt-8">
            <LocaleSwitcher />
          </footer>
        ) : null}
      </main>
    </div>
  );
}
