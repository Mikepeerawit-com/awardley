import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Plus, Search, SlidersHorizontal, X } from "lucide-react";

import { toolClass } from "@/components/frame/top-line";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PopDetails } from "@/components/ui/pop-details";
import { tenderProgresses } from "@/lib/tenders/progress";
import {
  activeView,
  everything,
  isFiltering,
  toggleProgress,
  withFilter,
  worklistFilterKeys,
  worklistFilterQuery,
  worklistViews,
  type WorklistFilter,
} from "@/lib/tenders/worklist-filter";
import { cn } from "@/lib/utils";

/**
 * What reduces the list before it is read (ADR-0025), where the drawings have it: in the
 * page's own top line (ADR-0045).
 *
 * **Everything here is a link or the browser's own form**, so it works before hydration, back
 * goes where a reader expects, and what is applied is always in the address.
 */
const href = (filter: WorklistFilter) => `/tenders${worklistFilterQuery(filter)}`;

/** The four views and the search on a computer; the finer choices, at both widths. */
export function ListTools({ filter }: { filter: WorklistFilter }) {
  const t = useTranslations("tenders");

  return (
    <div className="flex items-center lg:relative lg:gap-1">
      <nav aria-label={t("filter.viewsLabel")} className="mr-1 hidden gap-0.5 lg:flex">
        <Views filter={filter} />
      </nav>
      <SearchForm filter={filter} className="hidden w-64 lg:block" />
      <Refine filter={filter} />
      <Link
        href="/tenders/new"
        prefetch={false}
        aria-label={t("record")}
        className={`${toolClass} lg:hidden`}
      >
        <Plus aria-hidden className="size-5" />
      </Link>
    </div>
  );
}

/**
 * The finer choices, behind one press. On a phone the search is in there with them, until it is
 * in use: it then stands in the top line itself, and this stays beside it (`searching`).
 */
function Refine({ filter, searching = false }: { filter: WorklistFilter; searching?: boolean }) {
  const t = useTranslations("tenders");
  const refined = filter.progress.length > 0 || filter.notYetSourced;

  return (
    <PopDetails key={worklistFilterQuery(filter)} className={cn("group", searching && "lg:hidden")}>
      <summary
        className={cn(
          toolClass,
          "group-open:bg-selected cursor-pointer list-none [&::-webkit-details-marker]:hidden",
          refined && (searching ? "text-foreground" : "lg:text-foreground"),
        )}
      >
        {searching ? null : <Search aria-hidden className="size-5 lg:hidden" />}
        <SlidersHorizontal
          aria-hidden
          className={searching ? "size-5" : "hidden size-4 lg:block"}
        />
        {searching ? null : <span className="sr-only lg:hidden">{t("filter.searchSubmit")}</span>}
        <span className={cn("sr-only", !searching && "max-lg:hidden")}>{t("filter.refine")}</span>
      </summary>
      <div className="bg-popover text-popover-foreground shadow-raised lg:rounded-surface absolute inset-x-0 top-full z-40 flex flex-col gap-4 p-4 whitespace-normal lg:inset-x-auto lg:right-0 lg:mt-1 lg:w-76 lg:gap-3 lg:p-3">
        {searching ? null : <SearchForm filter={filter} className="lg:hidden" />}
        <nav
          aria-label={t("filter.viewsLabel")}
          className="-ml-1 flex flex-wrap gap-0.5 lg:hidden"
        >
          <Views filter={filter} />
        </nav>
        <Choices label={t("filter.progressLabel")}>
          {tenderProgresses.map((progress) => (
            <Choice
              key={progress}
              href={href(toggleProgress(filter, progress))}
              on={filter.progress.includes(progress)}
            >
              {t(`progress.${progress}`)}
            </Choice>
          ))}
        </Choices>
        <Choices label={t("filter.only")}>
          <Choice href={href(withFilter(filter, { mine: !filter.mine }))} on={filter.mine}>
            {t("filter.mine")}
          </Choice>
          <Choice
            href={href(withFilter(filter, { notYetSourced: !filter.notYetSourced }))}
            on={filter.notYetSourced}
            title={t("filter.notYetSourcedHint")}
          >
            {t("filter.notYetSourced")}
          </Choice>
        </Choices>
      </div>
    </PopDetails>
  );
}

/** On a phone, a search in use stands in place of the page's name until it is closed. */
export function SearchInUse({ filter }: { filter: WorklistFilter }) {
  const t = useTranslations("tenders.filter");

  return (
    <div className="-ml-1 flex min-w-0 flex-1 items-center gap-1 lg:hidden">
      <SearchForm filter={filter} className="min-w-0 flex-1" />
      <Refine filter={filter} searching />
      <Link
        href={href(withFilter(filter, { text: "" }))}
        prefetch={false}
        aria-label={t("closeSearch")}
        className={toolClass}
      >
        <X aria-hidden className="size-5" />
      </Link>
    </div>
  );
}

function Views({ filter }: { filter: WorklistFilter }) {
  const t = useTranslations("tenders.filter");
  const view = activeView(filter);

  return worklistViews.map((entry) => (
    <Choice
      key={entry.key}
      href={href(entry.filter)}
      on={view === entry.key}
      title={entry.key === "notYetSourced" ? t("notYetSourcedHint") : undefined}
    >
      {t(entry.key === "submitted" ? "sent" : entry.key)}
    </Choice>
  ));
}

function Choices({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span aria-hidden className="text-ink-faint text-xs">
        {label}
      </span>
      <div className="-ml-1 flex flex-wrap gap-1">{children}</div>
    </div>
  );
}

/** Words with a ground behind the one that is on; 44px to tap on a phone. */
function Choice({
  href,
  on,
  title,
  children,
}: {
  href: string;
  on: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      title={title}
      aria-current={on ? "true" : undefined}
      className="group/choice flex min-h-11 items-center lg:min-h-7"
    >
      <span
        className={cn(
          "rounded-control flex min-h-9 items-center px-2 text-sm lg:min-h-6 lg:text-xs",
          on
            ? "bg-selected text-foreground font-medium"
            : "text-ink-faint group-hover/choice:bg-hover",
        )}
      >
        {children}
      </span>
    </Link>
  );
}

/**
 * A `GET` form, so Enter is the whole of it. Every other part of the filter is carried in
 * hidden fields: without them a search would drop the view it was typed in.
 */
function SearchForm({ filter, className }: { filter: WorklistFilter; className?: string }) {
  const t = useTranslations("tenders.filter");
  const carried = new URLSearchParams(worklistFilterQuery(filter).slice(1));

  carried.delete(worklistFilterKeys.text);

  return (
    <form method="get" action="/tenders" role="search" className={className}>
      {[...carried].map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Input
        key={filter.text}
        type="search"
        name={worklistFilterKeys.text}
        defaultValue={filter.text}
        aria-label={t("searchLabel")}
        placeholder={t("searchPlaceholder")}
        autoComplete="off"
        enterKeyHint="search"
        className="placeholder:text-ink-faint lg:bg-field lg:h-7 lg:border-transparent lg:px-2 lg:text-xs"
      />
    </form>
  );
}

/**
 * What was left out and the way back to it, because a list that is shorter than it could be
 * has to say so (ADR-0025). On a computer the view that is on says it by itself.
 */
export function FilterLine({
  filter,
  matched,
  onList,
  suppressedMissed,
}: {
  filter: WorklistFilter;
  matched: number;
  onList: number;
  suppressedMissed: number;
}) {
  const t = useTranslations("tenders");
  const view = activeView(filter);
  const [progress, ...more] = filter.progress;
  // What "Needs prices", and the one Progress picked, are short for.
  const meanings = [
    ...(filter.notYetSourced ? [t("filter.notYetSourcedHint")] : []),
    ...(progress === undefined || progress === "submitted" || more.length > 0
      ? []
      : [t(`progressHint.${progress}`)]),
  ];
  const names = [
    ...(filter.mine ? [t("filter.mine")] : []),
    ...(filter.notYetSourced ? [t("filter.notYetSourced")] : []),
    ...filter.progress.map((progress) => t(`progress.${progress}`)),
    ...(filter.text.trim() === "" ? [] : [`“${filter.text.trim()}”`]),
    t("filter.showing", { matched, onList }),
  ];

  return (
    <>
      {isFiltering(filter) ? (
        <div
          className={cn(
            line,
            "text-muted-foreground",
            view !== null && view !== "notYetSourced" && "lg:hidden",
          )}
        >
          <p className="min-w-0 break-words tabular-nums">
            {names.join(" · ")}
            {meanings.map((meaning) => (
              <span key={meaning} className="text-ink-faint block lg:ml-3 lg:inline">
                {meaning}
              </span>
            ))}
          </p>
          <LineLink href={href(everything)}>{t("filter.clear")}</LineLink>
        </div>
      ) : null}
      {suppressedMissed > 0 ? (
        <div className={cn(line, "text-alarm-ink")}>
          <p className="min-w-0 break-words">
            {filter.revealMissed
              ? t("filter.revealedMissed", { count: suppressedMissed })
              : t("filter.suppressedMissed", { count: suppressedMissed })}
          </p>
          <LineLink href={href(withFilter(filter, { revealMissed: !filter.revealMissed }))}>
            {t(filter.revealMissed ? "filter.hideMissed" : "filter.showMissed")}
          </LineLink>
        </div>
      ) : null}
    </>
  );
}

const line =
  "border-hairline-soft flex min-h-11 min-w-0 items-center justify-between gap-x-4 border-b py-1 pr-2 pl-4 text-xs lg:min-h-9 lg:justify-start lg:pr-5 lg:pl-12";

function LineLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      prefetch={false}
      className="text-signal-ink rounded-control inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-2 font-medium hover:underline lg:min-h-7 lg:min-w-0"
    >
      {children}
    </Link>
  );
}

/**
 * A list with nothing in it, in one sentence where its first row would be, and the way on.
 *
 * Its reasons are opposite news and never share a sentence: nothing was ever recorded, all
 * of it is finished, none of it is this reader's, or a search or a filter matched nothing.
 */
export function NothingListed({
  filter,
  total,
  onList,
}: {
  filter: WorklistFilter;
  total: number;
  onList: number;
}) {
  const t = useTranslations("tenders");
  const text = filter.text.trim();
  const narrowed = isFiltering(withFilter(filter, { text: "" }));
  const only = activeView(filter);

  if (total === 0) {
    return (
      <Nothing says={t("empty")}>
        <Button nativeButton={false} render={<Link href="/tenders/new" prefetch={false} />}>
          {t("record")}
        </Button>
      </Nothing>
    );
  }

  const say =
    text !== ""
      ? t(narrowed ? "filter.noMatchTextHere" : "filter.noMatchText", { text })
      : onList === 0
        ? t("allClear")
        : only === "mine"
          ? t("filter.mineEmpty")
          : t("filter.noMatch");

  return (
    <Nothing says={say}>
      {text !== "" && narrowed ? (
        <Way href={href(withFilter(everything, { text }))}>{t("filter.searchEverything")}</Way>
      ) : null}
      {text !== "" ? (
        <Way href={href(withFilter(filter, { text: "" }))}>{t("filter.clearText")}</Way>
      ) : (
        <Way href={href(everything)}>{t("filter.showEverything")}</Way>
      )}
    </Nothing>
  );
}

function Nothing({ says, children }: { says: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 px-4 py-3 lg:pr-5 lg:pl-12">
      <p className="text-muted-foreground max-w-[560px] wrap-anywhere">{says}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Way({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button
      variant="outline"
      nativeButton={false}
      render={<Link href={href} prefetch={false} />}
      // Two of them share a row, on the narrowest phone too.
      className="max-[379px]:px-2.5"
    >
      {children}
    </Button>
  );
}
