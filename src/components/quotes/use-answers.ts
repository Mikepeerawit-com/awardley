"use client";

import { useLayoutEffect, useRef, useState } from "react";

import type { Typed } from "@/components/quotes/quote-fields";
import { chosenCurrency, type SubmittedQuote } from "@/lib/quotes/quote-form";

/**
 * **What the form of a price holds, read off the form itself.**
 *
 * The fields are the only place an answer is kept, so what is posted is what is on the screen.
 * The words made out of the answers (the amount on the button, the unit in a label, the fields
 * that only some answers need) are read from them here, after each change and once when the page
 * takes the form over: on a slow line the form is there before its scripts are, and what was
 * filled in by then told nobody. Until that first look the words name no amount and no unit.
 */
export function useAnswers(defaults: SubmittedQuote, { currency }: { currency?: string } = {}) {
  const form = useRef<HTMLFormElement>(null);
  const [typed, setTyped] = useState<Typed>({
    currency: defaults.currency,
    matchType: defaults.matchType,
    unitPrice: "",
    quotedUnit: "",
  });

  function read() {
    if (form.current === null) return;

    const answers = new FormData(form.current);
    const text = (name: string) => String(answers.get(name) ?? "");
    const next: Typed = {
      // A correction tells its currency and does not ask for it.
      currency: currency ?? chosenCurrency(answers),
      matchType: text("matchType"),
      unitPrice: text("unitPrice"),
      quotedUnit: text("quotedUnit"),
    };

    setTyped((last) =>
      (Object.keys(next) as (keyof Typed)[]).every((name) => last[name] === next[name])
        ? last
        : next,
    );
  }

  // After every drawing, because the fields may be new ones: it changes nothing where they say
  // what they said.
  useLayoutEffect(read);

  return { form, typed, read };
}
