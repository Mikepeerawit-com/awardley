import { readFileSync } from "node:fs";

import { afterEach, expect, it, vi } from "vitest";

import { createStorageClient } from "./storage-client";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** It goes to the browser with every screen that can upload, so what it imports is paid for there. */
it("brings the Storage part of the library to the browser, and not the whole of it", () => {
  const source = readFileSync(new URL("./storage-client.ts", import.meta.url), "utf8");
  const imported = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map(([, name]) => name);

  expect(imported).toEqual(["@supabase/storage-js"]);
});

it.each(["https://project.example.test", " https://project.example.test/ "])(
  "sends a file to the same place for the address %j",
  async (address) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", address);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "a-key");
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ Key: "images/a.jpg" }));

    await createStorageClient().storage.from("images").uploadToSignedUrl("a.jpg", "a-token", new Blob(["x"]));

    const [[url, init]] = sent.mock.calls;
    const headers = new Headers(init?.headers);

    expect(url).toBe("https://project.example.test/storage/v1/object/upload/sign/images/a.jpg?token=a-token");
    expect(headers.get("apikey")).toBe("a-key");
    expect(headers.get("authorization")).toBe("Bearer a-key");
  },
);
