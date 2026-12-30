import { describe, expect, it } from "vitest";

import { decimalsStored, storedPrice } from "./stored-price";

describe("the price as it will be stored", () => {
  it.each([
    ["640", 640],
    ["640.50", 640.5],
    // An exponent is a number too, in a number field.
    ["1e-3", 0.001],
    ["2.5e3", 2500],
    // Four decimals, rounded half up on the digits and not on their binary neighbours.
    ["1.23456", 1.2346],
    ["1.00005", 1.0001],
    ["1.00015", 1.0002],
    ["8.12345", 8.1235],
    ["0.00005", 0.0001],
    ["9999999999.99994", 9999999999.9999],
    // Just under the middle, by less than the same number four places up can say.
    ["0.0018499999999999999", 0.0018],
    ["1.23445", 1.2345],
    ["5e-5", 0.0001],
  ])("keeps %s as %d", (typed, stored) => {
    expect(storedPrice(typed)).toBe(stored);
  });

  it.each(["", "0", "-3", "abc", "1e999", "0.00004", "4.9999e-5", "1e-7"])("has none to name for %j", (typed) => {
    expect(storedPrice(typed)).toBeNull();
  });

  it("counts the decimals it has of its own", () => {
    expect([640, 640.5, 1.2346, 0.0001].map(decimalsStored)).toEqual([0, 1, 4, 4]);
  });
});
