import { expect, it } from "vitest";
import manifest from "../package.json";

it("keeps the shadcn CLI out of the production install", () => {
  expect(manifest.dependencies).not.toHaveProperty("shadcn");
});
