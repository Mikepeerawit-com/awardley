"use client";

import { Check, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";

import { CurrencyChoice, CurrencyName, OtherCurrency } from "@/components/quotes/currency-choice";
import type { SaveProblem, SaveState } from "@/components/quotes/use-quote-save";
import { decimalsOf, useMoney } from "@/components/request/amount";
import { Input } from "@/components/ui/input";
import { useHandsOnFocus } from "@/components/ui/keeps-focus";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Unfold } from "@/components/ui/unfolds";
import { useIsLive } from "@/components/ui/use-is-live";
import type { SubmittedQuote } from "@/lib/quotes/quote-form";
import { decimalsStored, storedPrice } from "@/lib/quotes/stored-price";

/** What is typed so far, as far as the words on the panel depend on it: see `useAnswers`. */
export type Typed = {
  unitPrice: string;
  /** Empty while "Other" is chosen and no currency in its list. */
  currency: string;
  quotedUnit: string;
  matchType: string;
};

/**
 * The fields a Quote is made of, on the form that adds one and the form that corrects one, so
 * that a correction can never accept what adding refuses.
 *
 * **Supplier, price and currency, and everything else behind More** (ADR-0045). Those three
 * are what most prices are; the others have a sensible answer already or none at all.
 *
 * **The inputs keep their own values, every one of them**, and nothing here holds a second copy.
 * What the panel's words are made of is read back from them: the unit that "Price for one …"
 * names, and the amount the button saves.
 *
 * **A field behind More can be what is wrong**, and then More opens by itself: nobody can put
 * right what they cannot see.
 */
export function QuoteFieldInputs({
  defaults,
  typed,
  reportingCurrency,
  replaces,
  converted = null,
  state,
  openMore = false,
  photos,
}: {
  /** What the form starts with: a blank, or the stored Quote. */
  defaults: SubmittedQuote;
  typed: Typed;
  reportingCurrency: string;
  /**
   * The amount this correction takes the place of. With it the currency is told and not asked,
   * because changing it would change what the stored price means (ADR-0018).
   */
  replaces?: string;
  /** What that amount is in the Tender's Reporting Currency, and at which rate. */
  converted?: ReactNode;
  /** The last answer to a save. */
  state: SaveState;
  openMore?: boolean;
  photos: ReactNode;
}) {
  const t = useTranslations("quotes");
  const more = useRef<HTMLDetailsElement>(null);
  const isLive = useIsLive();
  const isDifferent = typed.matchType === "alternative";
  const unit = typed.quotedUnit.trim();
  const unfold = useCallback(() => {
    if (more.current !== null) more.current.open = true;
  }, []);
  // Saved from the keyboard with the panel staying for its photos, the fields are new ones.
  const fields = useHandsOnFocus<HTMLDivElement>((gone) => {
    const form = gone.closest("form");

    return () => form?.querySelector<HTMLElement>("[data-first]");
  });

  useEffect(() => {
    if (isBehindMore(state.error, unit)) unfold();
    // Only when an answer arrives. What is typed after it does not open anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <div ref={fields} className="flex flex-col gap-5 lg:gap-4">
      <Field id="supplierName" label={t("supplier")}>
        <Input
          id="supplierName"
          name="supplierName"
          data-first
          defaultValue={defaults.supplierName}
          autoComplete="off"
        />
      </Field>

      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2 lg:gap-x-3">
        <Field id="unitPrice" label={unit === "" ? t("unitPrice") : t("priceForOne", { unit })}>
          <Input
            id="unitPrice"
            name="unitPrice"
            type="number"
            // `decimal`: the numeric keypad of an iPhone has no decimal point.
            inputMode="decimal"
            min="0"
            step="any"
            autoComplete="off"
            className="no-spinner tabular-nums"
            defaultValue={defaults.unitPrice}
          />
        </Field>
        {replaces === undefined ? (
          <CurrencyChoice
            defaultValue={defaults.currency}
            reportingCurrency={reportingCurrency}
          />
        ) : (
          <div className="flex flex-col gap-label">
            <span className="text-muted-foreground text-xs">{t("currency")}</span>
            <p className="flex h-11 items-center gap-1 lg:h-8">
              <CurrencyName currency={defaults.currency} />
            </p>
          </div>
        )}
      </div>

      {replaces === undefined ? (
        <OtherCurrency
          value={typed.currency}
          defaultValue={defaults.currency}
          reportingCurrency={reportingCurrency}
        />
      ) : (
        <div className="text-muted-foreground -mt-3 flex flex-col gap-1 text-xs break-words lg:-mt-2">
          {converted}
          <p>
            {/* In another unit by now, it would read as the old amount for the new one. Before the
                page can answer nobody has read the unit yet, which is not another one. */}
            {!isLive || unit === defaults.quotedUnit || defaults.quotedUnit === ""
              ? t("replaces", { amount: replaces })
              : t("replacesPer", { amount: replaces, unit: defaults.quotedUnit })}
          </p>
        </div>
      )}

      <details ref={more} open={openMore || defaults.matchType === "alternative"} className="group/more">
        <summary className="text-muted-foreground hover:text-foreground rounded-control flex min-h-11 cursor-pointer list-none items-start gap-2 text-sm font-medium lg:min-h-8 lg:items-center [&::-webkit-details-marker]:hidden">
          <ChevronDown
            aria-hidden
            className="text-icon size-4 shrink-0 -rotate-90 group-open/more:rotate-0 max-lg:mt-3.5"
          />
          <span className="min-w-0 max-lg:py-2.5 lg:flex lg:items-baseline lg:gap-2">
            {t("more")}
            <span className="text-ink-faint block min-w-0 text-[13px] font-normal group-open/more:hidden lg:truncate">
              {t("moreHint")}
            </span>
          </span>
        </summary>

        <div className="flex flex-col gap-5 pt-2 pb-1 lg:gap-4">
          <div className="flex flex-col gap-3">
            <label className="relative flex min-h-11 w-fit items-center gap-2 text-sm lg:min-h-7">
              <input
                type="checkbox"
                name="matchType"
                value="alternative"
                defaultChecked={defaults.matchType === "alternative"}
                className="peer absolute inset-0 m-0 size-full opacity-0"
              />
              <span
                aria-hidden
                className="border-input peer-checked:bg-primary peer-checked:border-primary text-primary-foreground peer-focus-visible:outline-ring flex size-5 shrink-0 items-center justify-center rounded-[4px] border bg-[var(--field-ground)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 lg:size-4 [&>svg]:invisible peer-checked:[&>svg]:visible"
              >
                <Check className="size-3.5 lg:size-3" />
              </span>
              {t("different")}
            </label>
            {/* Required once it is asked for. An Alternative that does not say what was
                offered is the one Quote nobody can judge. */}
            {isDifferent ? (
              <div className="ml-7 lg:ml-6">
                <Field id="alternativeProductName" label={t("alternativeProductName")}>
                  <Input
                    id="alternativeProductName"
                    name="alternativeProductName"
                    required
                    autoComplete="off"
                    defaultValue={defaults.alternativeProductName}
                  />
                </Field>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-end gap-x-3">
            <Field id="quotedUnit" label={t("quotedUnit")}>
              <Input
                id="quotedUnit"
                name="quotedUnit"
                autoComplete="off"
                defaultValue={defaults.quotedUnit}
              />
            </Field>
            <Field id="quotedAt" label={t("quotedAt")}>
              <Input id="quotedAt" name="quotedAt" type="date" defaultValue={defaults.quotedAt} />
            </Field>
          </div>

          <div className="w-[calc(50%-6px)]">
            <Field id="leadTimeDays" label={t("leadTimeDays")}>
              <Input
                id="leadTimeDays"
                name="leadTimeDays"
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                className="no-spinner tabular-nums"
                defaultValue={defaults.leadTimeDays}
              />
            </Field>
          </div>

          <Unfold value={unfold}>{photos}</Unfold>

          <Field id="detailNotes" label={t("detailNotes")}>
            <Notes defaultValue={defaults.detailNotes} />
          </Field>
        </div>
      </details>
    </div>
  );
}

/**
 * The note, which keeps what was typed before the page could follow it, and the caret in it.
 *
 * React writes the text a textarea was sent with into it, as it takes it over and at every later
 * drawing; every other field it leaves alone. So a note that was changed by then is taken over as
 * one that says nothing. In one that was not, the caret is put back, and it is not drawn again
 * (`memo`) for what happens elsewhere in the form.
 */
const Notes = memo(function Notes({ defaultValue }: { defaultValue: string }) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [caret] = useState(caretBefore);
  const isChanged = useSyncExternalStore(
    neverChanges,
    () => false,
    () => isChangedBefore(defaultValue),
  );

  useLayoutEffect(() => {
    const note = textarea.current;

    if (caret === null || note === null || note.value !== inField(note.defaultValue)) return;

    note.setSelectionRange(...caret);
  }, [caret]);

  return (
    <Textarea
      ref={textarea}
      id="detailNotes"
      name="detailNotes"
      rows={2}
      defaultValue={isChanged ? "" : defaultValue}
    />
  );
});

const neverChanges = () => () => {};

/** The note that is there already: none on the server, and none where the form is newly opened. */
function noteBefore(): HTMLTextAreaElement | null {
  if (typeof document === "undefined") return null;

  return document.querySelector<HTMLTextAreaElement>("textarea[name=detailNotes]");
}

function isChangedBefore(sent: string): boolean {
  const note = noteBefore();

  return note !== null && note.value !== inField(sent);
}

/** As a field says it: a note comes back from being saved with other line ends than it has there. */
function inField(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Null where nobody is in it: setting a caret there would bring them to it in some browsers. */
function caretBefore(): Parameters<HTMLTextAreaElement["setSelectionRange"]> | null {
  const note = noteBefore();

  if (note === null || note !== document.activeElement) return null;

  return [note.selectionStart, note.selectionEnd, note.selectionDirection];
}

/** Opens More when the browser itself stops a save over a field in it. */
export function showInvalidField(event: FormEvent<HTMLFormElement>) {
  const details = (event.target as HTMLElement).closest("details");

  if (details !== null) details.open = true;
}

function isBehindMore(error: SaveProblem | undefined, unit: string): boolean {
  return (
    error === "invalid_lead_time" ||
    error === "invalid_date" ||
    error === "alternative_unnamed" ||
    // One refusal for the supplier and the unit: it is about this one only when it is blank.
    (error === "incomplete" && unit === "")
  );
}

/**
 * "Save THB 640.00": the button says the amount that will be stored, whatever way it was typed,
 * so a slipped decimal point is read before it is pressed. "Save price" until there is an amount
 * and a currency to name.
 */
export function useSaveLabel(typed: Typed): string {
  const t = useTranslations("quotes");
  const price = usePrice();
  const amount = storedPrice(typed.unitPrice);

  if (amount === null || typed.currency === "") return t("save");

  return t("saveAmount", { amount: price(amount, typed.currency) });
}

/** A price in a sentence, with the decimals of its currency or its own where they are more. */
export function usePrice(): (price: number, currency: string) => string {
  const money = useMoney();

  return (price, currency) =>
    money(price, currency, Math.max(decimalsStored(price), decimalsOf(currency)));
}

/** One labelled input. */
export function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-label">
      <Label htmlFor={id} className="min-w-0 wrap-anywhere">
        {label}
      </Label>
      {children}
    </div>
  );
}
