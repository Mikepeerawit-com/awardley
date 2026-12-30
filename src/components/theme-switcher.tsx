"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { switchTheme } from "@/app/actions/theme";
import { Segment, Segmented } from "@/components/ui/segmented";
import { themeChoices, type ThemeChoice } from "@/lib/theme/config";

/**
 * System, light or dark — the three answers, all three on screen at once.
 *
 * **The shape is {@link LocaleSwitcher}'s**, and deliberately: the two controls stand one
 * above the other wherever they are drawn, and a pair that behaved differently would read
 * as two features.
 *
 * **System is an option rather than the absence of one.** A control that offered light and
 * dark alone would leave a reader who wants to follow their phone with nothing to press,
 * and — worse — no way back once they had pressed either (ADR-0024).
 *
 * `current` is handed in rather than read here, because what the control must agree with
 * is *what the page is painted in*, which is the cookie the root layout resolved this
 * request from. The user row is what remembers the choice across devices; the cookie is
 * what the reader is looking at.
 *
 * Which option spins is state of its own rather than something derived from `isPending`,
 * which says only that *a* transition is running and not which theme it is for — the same
 * note the language switcher carries.
 */
export function ThemeSwitcher({
  current,
  size,
}: {
  current: ThemeChoice;
  size?: "sm";
}) {
  const t = useTranslations("themeSwitcher");
  const [isPending, startTransition] = useTransition();
  const [switchingTo, setSwitchingTo] = useState<ThemeChoice | null>(null);

  return (
    <Segmented label={t("label")} size={size}>
      {themeChoices.map((choice) => (
        <Segment
          key={choice}
          chosen={choice === current}
          size={size}
          busy={isPending}
          onClick={() => {
            setSwitchingTo(choice);
            startTransition(() => switchTheme(choice));
          }}
        >
          {t(choice)}
          {isPending && switchingTo === choice ? (
            <Loader2 aria-hidden className="size-3.5 animate-spin" />
          ) : null}
        </Segment>
      ))}
      {/* Mounted always, with the sentence appearing inside it, for the reason the
          language switcher states: a live region inserted at the same moment it gains its
          text is one several screen readers never announce. */}
      <span role="status" className="sr-only">
        {isPending ? t("switching") : ""}
      </span>
    </Segmented>
  );
}
