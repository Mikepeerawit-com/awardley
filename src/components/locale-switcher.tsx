"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { switchLocale } from "@/app/actions/locale";
import { locales, type Locale } from "@/i18n/config";
import { Segment, Segmented } from "@/components/ui/segmented";

/**
 * The way out of a language you cannot read: both of them, named in their own script.
 *
 * One control in three places: under the form on the signed-out screens, on Settings, and
 * small in the account menu on a computer (`size="sm"`), which only a pointer reaches.
 *
 * **Both languages stay on screen**, which is the part that must not be traded for space:
 * a reader who cannot read the language they are looking at needs to see the other one,
 * not find it behind a menu. That is the whole argument for the switcher being on the
 * signed-out screens at all: somebody who cannot read the login form cannot get past it.
 *
 * **The spinner, and why it is not a word.** Switching once did nothing but
 * disable them: the two buttons greyed out and that was the whole signal, which the #48
 * hand-check read exactly as it looks — *"the change are also slow"*, with nothing saying
 * work was under way (#57). So the button that was pressed grows a spinner, and the
 * sentence is said `sr-only`, where it costs no pixels and is the half a screen reader
 * needs. `locale-switcher.layout.test.tsx` measures the spun state at 390px, since a
 * control only wide enough before it is pressed is one nobody measured.
 *
 * Which button spins is state of its own rather than something derived from `isPending`,
 * which says only that *a* transition is running and not which language it is for.
 */
export function LocaleSwitcher({ size }: { size?: "sm" }) {
  const t = useTranslations("localeSwitcher");
  const current = useLocale();
  const [isPending, startTransition] = useTransition();
  const [switchingTo, setSwitchingTo] = useState<Locale | null>(null);

  return (
    <Segmented label={t("label")} size={size}>
      {locales.map((locale) => (
        <Segment
          key={locale}
          chosen={locale === current}
          size={size}
          busy={isPending}
          onClick={() => {
            setSwitchingTo(locale);
            startTransition(() => switchLocale(locale));
          }}
        >
          {t(locale)}
          {isPending && switchingTo === locale ? (
            <Loader2 aria-hidden className="size-3.5 animate-spin" />
          ) : null}
        </Segment>
      ))}
      {/* Mounted always, with the sentence appearing inside it, rather than mounted when
          there is something to say. A live region inserted at the same moment it gains
          its text is one several screen readers never announce, because they have nothing
          to compare it against — which would make this the silent half of a control whose
          whole point is that it stopped being silent. */}
      <span role="status" className="sr-only">
        {isPending ? t("switching") : ""}
      </span>
    </Segmented>
  );
}
