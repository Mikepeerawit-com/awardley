import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";

import { getThemeChoice } from "@/lib/theme/cookie";
import { themeClassName } from "@/lib/theme/config";

import "./globals.css";

/**
 * The Latin and numeral face. The CJK stack is *not* here: it is declared in `globals.css`
 * and drawn by the device.
 *
 * A Han face cannot be subset the way a Latin one can — there is no 100-glyph slice of a
 * script with tens of thousands of characters — so web-loading one is megabytes over a
 * phone network inside the WeCom webview, on the exact path a Group Robot reminder link
 * takes. `subsets: ["latin"]` is therefore the whole of what is fetched.
 *
 * **One variable file for every weight, and for the figures too** (ADR-0045). Inter's digits
 * are made to one width with `tabular-nums`, which `.money` in `globals.css` asks for, so a
 * column of prices lines up without a second typeface.
 */
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");

  return {
    title: t("name"),
    description: t("description"),
  };
}

/**
 * **The theme is on the document before anything else is** (#133).
 *
 * A pinned light or dark is the server's answer and arrives in the first byte of the
 * markup: there is no moment at which the page is painted in the other one, which is what
 * an Assignee tapping a Group Robot reminder at night is owed — that link lands in the
 * WeCom in-app webview over a phone network, the slowest path in the product and the one
 * where a flash lasts longest.
 *
 * **System is the class `theme-system` and nothing else**, because the operating system's
 * setting is the one thing a server cannot see. `globals.css` answers it with a
 * `prefers-color-scheme` media query rather than with a script, so it too is settled
 * before the first paint rather than corrected after it (ADR-0024).
 */
export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  const theme = themeClassName(await getThemeChoice());

  return (
    <html
      lang={locale}
      // Light is the absence of a class — `:root` already *is* the light palette — so the
      // trim is what keeps that case from leaving a stray space in the markup.
      className={`${theme} ${inter.variable} h-full antialiased`.trim()}
    >
      <body className="flex min-h-full flex-col">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
