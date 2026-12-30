import { useFormatter } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * **An amount of money in a column**: the currency's code on the left, the number on the
 * right, so the decimal points of a column stand under each other whatever the currency.
 *
 * The code and never the symbol, because `¥` is the yuan and the yen, and this column holds
 * what suppliers in different countries asked.
 */
export function Amount({
  amount,
  currency,
  strong = false,
  title,
  unit = null,
  className,
}: {
  amount: number;
  currency: string;
  strong?: boolean;
  title?: string;
  /** Said under the number wherever it is drawn, where that is not one of what is counted. */
  unit?: string | null;
  className?: string;
}) {
  const format = useFormatter();
  const decimals = decimalsOf(currency);
  const figure = "flex justify-end gap-1 whitespace-nowrap lg:justify-between lg:gap-1.5";
  const number = (
    <>
      <span className="text-muted-foreground">{currency}</span>{" "}
      <span
        className={cn("money", strong && "font-medium")}
        // A currency with no small coin leaves the room of ".00", so its digits stand under
        // the digits of the others.
        style={decimals === 0 ? { paddingRight: "calc(2ch + 0.28em)" } : undefined}
      >
        {format.number(amount, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })}
      </span>
    </>
  );

  return unit === null ? (
    <span title={title} className={cn("c-price", figure, className)}>
      {number}
    </span>
  ) : (
    <span title={title} className={cn("c-price", className)}>
      <span className={figure}>{number}</span>{" "}
      <span className="text-muted-foreground block max-w-36 text-right text-xs leading-4 wrap-anywhere max-lg:ml-auto lg:max-w-none">
        {unit}
      </span>
    </span>
  );
}

/** Money inside a sentence, written with the same code: "THB 160.00". */
export function useMoney(): (amount: number, currency: string, decimals?: number) => string {
  const format = useFormatter();

  return (amount, currency, decimals = decimalsOf(currency)) =>
    `${currency} ${format.number(amount, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
}

export function decimalsOf(currency: string): number {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}
