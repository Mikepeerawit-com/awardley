"use client";

import { useTranslations } from "next-intl";

import { Field } from "@/components/quotes/quote-fields";
import { NativeSelect } from "@/components/ui/native-select";
import { currencyOptions } from "@/lib/fx/currencies";

/**
 * **The currency beside the price**: the Tender's own and the yuan, one press each, and every
 * other one a published rate exists for behind "Other" (ADR-0036).
 *
 * The two fields keep their own answers, and `chosenCurrency` reads the currency out of them: it
 * is empty until one is really chosen.
 */
export function CurrencyChoice({
  defaultValue,
  reportingCurrency,
}: {
  defaultValue: string;
  reportingCurrency: string;
}) {
  const t = useTranslations("quotes");
  const near = nearCurrencies(reportingCurrency);

  return (
    <fieldset className="flex min-w-0 flex-col gap-label">
      <legend className="text-muted-foreground mb-label text-xs max-lg:sr-only">
        {t("currency")}
      </legend>
      <div className="bg-field rounded-control flex h-11 p-0.5 lg:h-8">
        {near.map((currency) => (
          <Choice key={currency} value={currency} defaultChecked={defaultValue === currency}>
            <CurrencyName currency={currency} />
          </Choice>
        ))}
        <Choice value="other" defaultChecked={!near.includes(defaultValue)}>
          {t("otherCurrency")}
        </Choice>
      </div>
    </fieldset>
  );
}

/** Every other currency, in the platform's own list. Drawn under the price, once asked for. */
export function OtherCurrency({
  value,
  defaultValue,
  reportingCurrency,
}: {
  /** The currency chosen now, which says whether to ask. */
  value: string;
  defaultValue: string;
  reportingCurrency: string;
}) {
  const t = useTranslations("quotes");
  const near = nearCurrencies(reportingCurrency);

  if (near.includes(value)) return null;

  return (
    <Field id="currency" label={t("whichCurrency")}>
      <NativeSelect
        id="currency"
        name="otherCurrency"
        required
        defaultValue={near.includes(defaultValue) ? "" : defaultValue}
      >
        <option value="" disabled>
          {t("pickCurrency")}
        </option>
        {currencyOptions(reportingCurrency)
          .filter((currency) => !near.includes(currency))
          .map((currency) => (
            <option key={currency} value={currency}>
              {currency}
            </option>
          ))}
      </NativeSelect>
    </Field>
  );
}

function nearCurrencies(reportingCurrency: string): string[] {
  return [...new Set([reportingCurrency, "CNY"])];
}

/** "THB baht". The code alone for a currency the app has no everyday word for. */
export function CurrencyName({ currency }: { currency: string }) {
  const t = useTranslations("quotes.currencyName");

  return (
    <>
      <span className="font-medium">{currency}</span>
      {currency === "THB" || currency === "CNY" ? (
        <>
          {" "}
          <span className="max-[379px]:sr-only">{t(currency)}</span>
        </>
      ) : null}
    </>
  );
}

function Choice({
  value,
  defaultChecked,
  children,
}: {
  value: string;
  defaultChecked: boolean;
  children: React.ReactNode;
}) {
  return (
    // 44px to press under a thumb: the strip is that tall, and its choices a little less.
    <label className="relative flex max-lg:after:absolute max-lg:after:inset-x-0 max-lg:after:-inset-y-0.5">
      <input
        type="radio"
        name="currencyChoice"
        value={value}
        defaultChecked={defaultChecked}
        className="peer absolute inset-0 z-10 m-0 size-full opacity-0"
      />
      <span className="text-muted-foreground peer-checked:border-key-line peer-checked:text-foreground peer-checked:shadow-key peer-focus-visible:outline-ring flex items-center gap-1 rounded-[6px] border border-transparent px-2 text-sm whitespace-nowrap peer-checked:bg-[var(--seg-on)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 lg:rounded-[4px] lg:px-2.5">
        {children}
      </span>
    </label>
  );
}
