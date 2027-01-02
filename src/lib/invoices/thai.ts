import { createTranslator } from "use-intl/core";

import th from "@/messages/th.json";

/**
 * The words of the tax invoice pages, which are in Thai for everyone (ADR-0049).
 *
 * `th.json` has the shape of the other message files and holds only what these pages show. Thai
 * is not one of the app's languages: nobody can choose it. The pages read the same file through
 * `InThai`, and the menu takes their name from here.
 */
export const thaiMessages = th;

export function thai<N extends keyof typeof th>(namespace: N) {
  return createTranslator<typeof th, N>({ locale: "th", messages: th, namespace });
}
