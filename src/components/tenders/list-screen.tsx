import { useTranslations } from "next-intl";

import { Screen } from "@/components/screen";
import {
  FilterLine,
  ListTools,
  NothingListed,
  SearchInUse,
} from "@/components/tenders/list-tools";
import { RequestList } from "@/components/tenders/request-list";
import type { Names } from "@/components/tenders/request-step";
import type { Worklist } from "@/lib/tenders/worklist";
import { isFiltering, showsFinished, type WorklistFilter } from "@/lib/tenders/worklist-filter";

/** The tender list, drawn. What it reads is the page's; what it says is all here. */
export function ListScreen({
  filter,
  worklist: { sections, total, onList, matched, suppressedMissed },
  names,
  today,
  timezone,
}: {
  filter: WorklistFilter;
  worklist: Worklist;
  names: Names;
  today: string;
  timezone: string;
}) {
  const t = useTranslations("tenders");
  // Where the finished are drawn they are counted too, or a search would say "0 of 9" over
  // the one it found.
  const finished = showsFinished(filter) ? sections.find(({ group }) => group === "finished") : null;
  const empty = sections.every((section) => section.tenders.length === 0);

  return (
    <Screen
      flush
      top={{
        kind: "title",
        title: t("title"),
        mark: true,
        tools: <ListTools filter={filter} />,
        over: filter.text === "" ? undefined : <SearchInUse filter={filter} />,
      }}
    >
      {/* An empty list says by itself what is applied, and the way out of it: all but what
          "Needs prices" counts, which its name is too short for. */}
      {suppressedMissed > 0 || filter.notYetSourced || (!empty && isFiltering(filter)) ? (
        <FilterLine
          filter={filter}
          matched={matched + (finished?.total ?? 0)}
          onList={finished ? total : onList}
          suppressedMissed={suppressedMissed}
        />
      ) : null}
      {empty ? (
        <NothingListed filter={filter} total={total} onList={onList} />
      ) : (
        <RequestList sections={sections} names={names} today={today} timezone={timezone} />
      )}
    </Screen>
  );
}
