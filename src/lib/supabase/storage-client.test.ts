import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

/** It goes to the browser with every screen that can upload, so what it imports is paid for there. */
it("brings the Storage part of the library to the browser, and not the whole of it", () => {
  const source = readFileSync(new URL("./storage-client.ts", import.meta.url), "utf8");
  const imported = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map(([, name]) => name);

  expect(imported).toEqual(["@supabase/storage-js"]);
});
