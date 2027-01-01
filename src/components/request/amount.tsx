import { useFormatter } from "next-intl";

import type { Money } from "@/lib/price-sheet/price-sheet";
import { decimalsStored, storedPrice } from "@/lib/quotes/stored-price";
import { cn } from "@/lib/utils";

/**
 * **The price of one unit, in a column**: the currency's code on the left, the number on the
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
  const { price, decimals } = unitPrice(amount, currency);
  const figure = "flex justify-end gap-1 whitespace-nowrap lg:justify-between lg:gap-1.5";
  const number = (
    <>
      <span className="text-muted-foreground">{currency}</span>{" "}
      <span
        className={cn("money", strong && "font-medium")}
        // A price with fewer decimals than the column has leaves their room, and one with none
        // the room of the point too, so its digits stand under the digits of the others.
        style={{
          paddingRight: `calc((var(--places, ${leastPlaces}) - ${decimals}) * 1ch + ${decimals === 0 ? "0.28em" : "0px"})`,
        }}
      >
        {format.number(price, {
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

/** The decimals a column of prices has room for, whatever is in it. A longer price adds to them. */
const leastPlaces = 2;

/** How many a column of these prices needs: `--places` of whatever the amounts stand in. */
export function placesFor(prices: { unitPrice: number; currency: string }[]): number {
  return Math.max(
    leastPlaces,
    ...prices.map((one) => unitPrice(one.unitPrice, one.currency).decimals),
  );
}

/**
 * **The price of one unit as it is shown everywhere**: with the decimals of its currency, or its
 * own up to the four that are stored where they are more. THB 0.004 is not THB 0.00, and a
 * thousand of them are THB 4. A converted price is kept with six, and is said with four.
 */
function unitPrice(amount: number, currency: string): { price: number; decimals: number } {
  const price = storedPrice(String(amount)) ?? 0;

  return { price, decimals: Math.max(decimalsStored(price), decimalsOf(currency)) };
}

/** The price of one unit inside a sentence, a button or the name of one: "THB 0.004". */
export function usePrice(): (amount: number, currency: string) => string {
  const money = useMoney();

  return (amount, currency) => {
    const { price, decimals } = unitPrice(amount, currency);

    return money(price, currency, decimals);
  };
}

/**
 * Money inside a sentence, written with the same code: "THB 160.00". A total comes as its exact
 * digits, and `Intl` writes those as they are; only its type here says it takes a number.
 */
export function useMoney(): (amount: number | Money, currency: string, decimals?: number) => string {
  const format = useFormatter();

  return (amount, currency, decimals = decimalsOf(currency)) =>
    `${currency} ${format.number(amount as number, {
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
