import type { ReactNode } from "react";

import { AuthScreen } from "@/components/auth/auth-screen";
import { locales, type Locale } from "@/i18n/config";

import { joinWording } from "./join-wording";

/** Picks one sentence out of a language's words. */
export type JoinMessage = (words: (typeof joinWording)[Locale]) => string;

/**
 * One sentence said in each language, each marked with its own `lang` so that the type
 * scale and a screen reader both treat it as the script it is.
 */
export function InEveryLanguage({ message }: { message: JoinMessage }) {
  return locales.map((locale) => (
    <span key={locale} lang={locale} className="block">
      {message(joinWording[locale])}
    </span>
  ));
}

/** The invitation itself, around the Join button. No switcher: nothing is left to switch. */
export function JoinScreen({ children }: { children: ReactNode }) {
  return (
    <AuthScreen
      title={<InEveryLanguage message={(words) => words.title} />}
      languageSwitcher={false}
    >
      {children}
    </AuthScreen>
  );
}
