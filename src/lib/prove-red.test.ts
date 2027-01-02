import { expect, it } from "vitest";

it("fails on purpose, to see the gate go red", () => {
  expect(true).toBe(false);
});
