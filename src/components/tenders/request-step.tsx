import Link from "next/link";
import { useTranslations } from "next-intl";

import { PanelLink } from "@/components/panel/panel-link";
import { Button } from "@/components/ui/button";
import type { NextStep } from "@/lib/tenders/next-step";
import { cn } from "@/lib/utils";

/** What a screen calls people: a short name by id, and nothing for somebody who has left. */
export type Names = ReadonlyMap<string, string>;

/** Where an address names the Item whose people to pick: every Item with no price yet instead. */
export const everyItem = "all";

/**
 * The next step in a row of the list: a button where the reader can take it, and the words
 * alone where they cannot (ADR-0045).
 *
 * A button leads to where the step is done: the form for an Item's price, over this list, or
 * the client request opened at the Item it is about.
 */
export function RequestStep({
  tenderId,
  step,
  names,
  ownerName,
}: {
  tenderId: string;
  step: NextStep;
  names: Names;
  ownerName: string;
}) {
  const t = useTranslations("tenders");
  const page = `/tenders/${tenderId}`;
  const key = (href: string, words: string, panel = false) => (
    <Button
      variant="outline"
      size="sm"
      nativeButton={false}
      render={panel ? <PanelLink href={href} /> : <Link href={href} prefetch={false} />}
      className="text-foreground relative h-7 px-3 text-[13px] max-[379px]:px-2.5 after:absolute after:inset-x-0 after:-inset-y-[9px] lg:h-6 lg:px-2 lg:text-xs lg:after:hidden"
    >
      {words}
    </Button>
  );
  const words = (say: string, todo = false) => (
    <span title={say} className={cn("min-w-0 truncate", todo && "text-foreground")}>
      {say}
    </span>
  );

  switch (step.kind) {
    case "ask":
      return key(
        step.several
          ? `${page}?people=${everyItem}`
          : `${page}?people=${step.items[0]}#item-${step.items[0]}`,
        t(names.size > 1 ? "step.ask" : "step.askSelf"),
      );
    case "add":
    case "all_ruled_out":
    case "answered_unpriced":
      return key(
        `${page}/items/${step.items[0]}/quote`,
        t("step.add", { count: step.items.length }),
        true,
      );
    case "choose":
      return key(
        `${page}?item=${step.items[0]}#item-${step.items[0]}`,
        t("step.choose", { count: step.items.length }),
      );
    case "price_sheet":
      return step.unsold.length > 0
        ? key(`${page}?item=${step.unsold[0]}#item-${step.unsold[0]}`, t("request.key.sell"))
        : key(page, t("step.priceSheet"));
    case "ask_again":
      return words(t("step.askAgain", { people: together(t, step.people, names) }), true);
    case "no_supplier":
      return words(t("step.noSupplier", { count: step.items.length }), true);
    case "chosen":
    case "unread":
      return words(t("step.chosen"), true);
    case "wait":
      return words(t("step.wait", { count: step.items.length }));
    case "client":
      return words(
        t("step.client", { count: step.items.length === step.total ? 0 : step.items.length }),
      );
    case "result":
      return words(
        step.won > 0
          ? t("step.won", { won: step.won, offered: step.offered })
          : t(`outcome.value.${step.outcome}`),
      );
    case "owner":
      return words(t("step.owner", { name: ownerName }));
  }
}

/** In one order wherever they are listed, so that a row names the same people twice alike. */
function knownNames(people: string[], names: Names): string[] {
  return people.flatMap((id) => names.get(id) ?? []).sort((a, b) => a.localeCompare(b));
}

/** "Anan and Wei", "Anan and 2 others", and `none` where the names are not known any more. */
export function together(
  t: ReturnType<typeof useTranslations<"tenders">>,
  people: string[],
  names: Names,
): string {
  const known = knownNames(people, names);

  if (known.length === 0) return "none";
  if (known.length === 1) return known[0];
  if (known.length === 2) return t("people.two", { first: known[0], last: known[1] });

  return t("people.others", {
    first: known[0],
    others: known.length - 1,
    total: known.length,
  });
}

/** The people in a column of the list: two at most, and how many more. */
export function PeopleNames({ people, names }: { people: string[]; names: Names }) {
  const t = useTranslations("tenders");
  const known = knownNames(people, names);

  if (people.length === 0) {
    return <span className="text-ink-faint">{t("assignees.nobodySourcing")}</span>;
  }
  if (known.length === 0) return <span className="text-ink-faint">{t("people.gone")}</span>;

  const [first, last] = known;
  const shown = last === undefined ? first : t("people.list", { first, last });
  const more = known.length - 2;

  return more > 0 ? t("people.more", { names: shown, count: more }) : shown;
}
