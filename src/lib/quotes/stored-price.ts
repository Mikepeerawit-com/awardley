/**
 * **The price as it will be stored**, from what is typed: `unit_price` is `numeric(14,4)`, so
 * the database keeps four decimals and rounds half up. Null while there is no price above zero
 * to name, one that would be stored as zero included.
 *
 * For words only. What is posted is what was typed, and the database does the rounding.
 */
export function storedPrice(typed: string): number | null {
  const amount = Number(typed);

  if (!(amount > 0) || !Number.isFinite(amount)) return null;

  // By the digits that are sent and never by arithmetic, which is binary: moved four places,
  // 0.0018499999999999999 is already 18.5.
  const [digits, exponent = "0"] = String(amount).split("e");
  const [whole, fraction = ""] = digits.split(".");
  const all = whole + fraction;
  /** How many of them stand before the fifth decimal. */
  const kept = whole.length + Number(exponent) + 4;

  if (kept < 0) return null;

  const units = Number(all.slice(0, kept).padEnd(kept, "0")) + (all.charAt(kept) >= "5" ? 1 : 0);
  const stored = Number(`${units}e-4`);

  return stored > 0 ? stored : null;
}

/** How many decimals a stored price has of its own. */
export function decimalsStored(price: number): number {
  // Never written with an exponent below 1: the smallest stored price is 0.0001.
  return String(price).split(".")[1]?.length ?? 0;
}
