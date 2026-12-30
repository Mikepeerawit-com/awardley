import { expect, it } from "vitest";

import { shortNames } from "./short-names";

const called = (...names: string[]) => [
  ...shortNames(names.map((name, id) => ({ id: String(id), name }))).values(),
];

it("calls a colleague by the first name", () => {
  expect(called("Mali Chen", " Anan  Wongchai", "Wei")).toEqual(["Mali", "Anan", "Wei"]);
});

it("says the whole name of two who share a first one, and of nobody else", () => {
  expect(called("Anan Wongchai", "anan Srisuk", "Ploy Boonmee")).toEqual([
    "Anan Wongchai",
    "anan Srisuk",
    "Ploy",
  ]);
});

it("leaves a name written without spaces whole", () => {
  expect(called("王伟", "王芳")).toEqual(["王伟", "王芳"]);
});
