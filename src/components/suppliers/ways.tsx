import { useTranslations } from "next-intl";

import { waysOf, type Reach, type Way } from "@/lib/suppliers/reach";

/** Each way to reach a supplier in words: "LINE @sample-nid", "Tel 02-000-0001". */
export function useWays(): (reach: Omit<Reach, "contactPerson">) => string[] {
  const t = useTranslations("suppliers.way");

  return (reach) =>
    waysOf(reach).map(({ kind, text }) =>
      // An address says by itself what it is, and nobody has said it of the other.
      kind === "email" || kind === "typed" ? text : t(kind, { id: text }),
    );
}

export type { Way };
