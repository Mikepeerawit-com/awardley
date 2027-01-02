import "server-only";

import type { Member } from "@/lib/org/members";
import { decisionsOn, type ItemDecision } from "@/lib/quotes/decisions";
import { answersBy, countItemSourcing, itemsAllRuledOut } from "@/lib/quotes/quotes";
import { inBatches } from "@/lib/supabase/in-batches";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";
import {
  requestGroups,
  requestState,
  type PriceSheetRead,
  type RequestGroup,
  type RequestState,
  type StepItem,
} from "@/lib/tenders/next-step";
import {
  notYetSourcedCount,
  tenderProgress,
  yourProgress,
  type SourcedItem,
  type TenderProgress,
} from "@/lib/tenders/progress";
import { tenderOutcome } from "@/lib/tenders/outcome";
import { decidedAt, listTenders, type TenderSummary } from "@/lib/tenders/tenders";
import {
  everything,
  matchesFilter,
  showsFinished,
  type WorklistFilter,
} from "@/lib/tenders/worklist-filter";

/**
 * The tender list, assembled as a worklist.
 *
 * This is the app's home and the answer to "what do I do next" at 9am. It is grouped by
 * **whose move it is** (ADR-0045), with Submission Missed pinned above as the single
 * exception, and **every Tender appears in exactly one group**. A row that shows up in two
 * places is a report; a row that shows up in one is a job.
 *
 * Nothing here is stored. `@/lib/tenders/next-step` holds the rule as arithmetic and is
 * tested as arithmetic; this file is the read it runs over, in a fixed number of queries
 * however many Tenders there are. The one that is asked per Tender is asked of the reader's
 * own with every price in and nothing sent, which is a handful.
 *
 * `today` is a `yyyy-mm-dd` day **already resolved in the org's timezone** and passed in
 * from the request boundary (ADR-0010). It is not resolved here and must not be: Vercel
 * runs UTC, so a boundary computed server-local rolls the day seven hours early for
 * everybody in Bangkok, and every deadline on this screen would go red the previous
 * afternoon.
 */

/** One row of the list: what it shows, and what it asks of the reader. */
export type WorklistRow = TenderSummary & {
  itemCount: number;
  /** For the filter, and no row draws it: the Owner's reading, or the reader's own. */
  progress: TenderProgress;
  /** How many Items nobody has answered for, or this reader has not. For the filter, as above. */
  notYetSourced: number;
  /** Everybody sourcing this Tender, by id. */
  assigneeUserIds: string[];
  isOwner: boolean;
  /** The group, the next step, the count and the date, worked out for this reader. */
  state: RequestState;
  /** The instant of its last Outcome. The Owner's finished Tenders have one, no others. */
  finishedAt: string | null;
};

export type WorklistSection = {
  group: RequestGroup;
  tenders: WorklistRow[];
  /** How many there are: of the finished, more than are drawn. */
  total: number;
};

/**
 * The finished pile only grows, so the list draws its latest and the search finds the rest.
 */
export const finishedShown = 50;

export type Worklist = {
  /** Every group, always, empty ones included — see {@link listWorklist}. */
  sections: WorklistSection[];
  /**
   * Every Tender the org has, the finished ones included.
   *
   * Carried because an empty worklist has two meanings that must not be shown the same
   * sentence: a team who has recorded nothing yet, and a team who has finished
   * everything. Counted here rather than re-queried, since the rows are already in hand.
   */
  total: number;
  /**
   * How many Tenders are **still open**, before the filter — the size of the backlog rather
   * than the size of what is being looked at.
   *
   * The pair `matched` / `onList` is what lets the screen say "12 of 47" honestly. A
   * reader narrowing a list needs to know what they narrowed *from*, or the filter is a
   * thing that makes rows vanish.
   */
  onList: number;
  /** How many survived the filter. Equal to `onList` when nothing is being filtered. */
  matched: number;
  /**
   * Missed submissions the filter hid.
   *
   * **The one thing this screen refuses to let a filter bury.** ADR-0007 calls Submission
   * Missed *"the failure the product exists to prevent"* and pins it above every group so
   * that nobody has to go looking for it. A filter that silently dropped one would undo
   * exactly that, and quietly — the row would not be marked missing, it would just not be
   * there.
   *
   * The alternative was exempting the group from filtering altogether, and it was
   * rejected: a reader who asked for Mine and got somebody else's Tenders back has been
   * told their filter does not mean what it says, which breaks every other control on the
   * bar. So the filter applies uniformly and the screen states the cost instead.
   *
   * Counted the same whether or not the reader revealed them: this is *how many the
   * filter excludes*, and the reveal changes whether they are drawn, not whether the
   * filter would have kept them. The screen reads `revealMissed` to pick which of the
   * two sentences to say, and the number is the same in both.
   *
   * Revealed rows are **not** in {@link matched}, which counts what survived the filter.
   */
  suppressedMissed: number;
};

/**
 * The whole list, group by group, in the order the groups are drawn.
 *
 * All the sections are always returned, empty ones included: the order is the product
 * decision, and a caller that had to reassemble it from whatever came back could get it
 * wrong. Drawing or skipping an empty group is the screen's business.
 *
 * A Tender whose every Outcome is recorded is finished. It is not work, so it is not in
 * `onList`, and {@link showsFinished} says when it is drawn.
 */
export async function listWorklist(
  today: string,
  /** The caller's own, whose day and people the rest of the screen goes by. */
  orgId: string,
  store: SessionCookieStore,
  /**
   * What the URL asked for, who is asking, and whether their plan has a price sheet.
   *
   * `filter` defaults to **Everything** rather than to what a bare `/tenders` means, because
   * the filter is a property of one screen's URL. Without a `viewerId` nothing is anybody's
   * own, so no row counts anything and none has a step to take. Nor is it known what the plan
   * has unless the caller says so, and then nobody is told that a Tender is ready to send.
   * `members` are the people still in the company, who alone can be waited for.
   */
  options: {
    filter?: WorklistFilter;
    viewerId?: string | null;
    priceSheet?: PriceSheetRead;
    members?: Member[];
  } = {},
): Promise<Worklist> {
  const filter = options.filter ?? everything;
  const viewerId = options.viewerId ?? null;
  const members = new Set(options.members?.map(({ id }) => id));
  const tenders = await listTenders(orgId, store);
  const isOwner = (tender: TenderSummary) =>
    viewerId !== null && tender.ownerUserId === viewerId;

  // An Item absent from the first map is one nobody has answered for, and it is asked about the
  // reader's own Tenders alone. The second is their own answers on what they hold and do not
  // own, which is all that any part of the list may turn on there (ADR-0020).
  //
  // Neither is asked about a finished Tender that is not drawn. Its Outcomes alone put it with
  // the finished, and those are most of what an organisation has.
  const asked = showsFinished(filter)
    ? tenders
    : tenders.filter(({ items }) => tenderOutcome(items) === null);
  const [sourcing, own] = await Promise.all([
    countItemSourcing(
      asked.filter(isOwner).flatMap((tender) => tender.items.map((item) => item.id)),
      store,
    ),
    answersBy(
      viewerId === null
        ? []
        : asked
            .filter((tender) => !isOwner(tender))
            .flatMap((tender) => tender.items)
            .filter((item) => item.assigneeUserIds.includes(viewerId))
            .map((item) => item.id),
      { userId: viewerId ?? "", orgId },
      createSessionClient(store),
    ),
  ]);

  const classified = tenders.map((tender) => {
    const { items: listItems, ...summary } = tender;
    const owned = isOwner(tender);
    const sourced: SourcedItem[] = listItems.map((item) => ({
      outcome: item.outcome,
      ...(owned
        ? (sourcing.get(item.id) ?? unanswered)
        : {
            quoteCount: own.priced.has(item.id) ? 1 : 0,
            noSupplierFoundCount: own.noSupplier.has(item.id) ? 1 : 0,
          }),
    }));

    return {
      summary,
      isOwner: owned,
      // Of somebody else's Tender, the Items the reader holds and no others.
      asClassified: {
        ...summary,
        items: sourced.filter(
          (_, index) =>
            owned || (viewerId !== null && listItems[index].assigneeUserIds.includes(viewerId)),
        ),
      },
      items: listItems.map(
        (item, index): StepItem => ({
          id: item.id,
          outcome: item.outcome,
          finders: item.assigneeUserIds,
          priced: sourced[index].quoteCount > 0,
          noSupplier: sourced[index].noSupplierFoundCount > 0,
        }),
      ),
    };
  });

  type Classified = (typeof classified)[number];
  const stateOf = ({ summary, items, isOwner }: Classified) =>
    requestState(
      { ...summary, items },
      { id: viewerId, isOwner, priceSheet: options.priceSheet ?? "unread", members },
      today,
    );

  const firstLook = new Map(classified.map((entry) => [entry.summary.id, stateOf(entry)]));

  // Which prices are chosen or ruled out is told to the Owner alone and one Tender at a time, so
  // it is asked of the Tenders it can change the answer for: those with every price in.
  const [decided, finished] = await Promise.all([
    inBatches(
      [...firstLook].flatMap(([id, { step }]) => (step.kind === "choose" ? id : [])),
      async ([tenderId]): Promise<[string, Decided][]> => {
        const { items } = classified.find(({ summary }) => summary.id === tenderId)!;
        const itemIds = items.filter((item) => item.priced).map((item) => item.id);
        const [decisions, allRuledOut] = await Promise.all([
          decisionsOn(tenderId, store),
          itemsAllRuledOut({ tenderId, itemIds }, store),
        ]);

        return [[tenderId, { decisions, allRuledOut }]];
      },
      1,
    ).then((all) => new Map(all)),
    // Asked of all of them, whoever owns them, or the latest fifty would not be the latest.
    decidedAt(
      showsFinished(filter)
        ? [...firstLook].flatMap(([id, { group }]) => (group === "finished" ? id : []))
        : [],
      store,
    ),
  ]);

  const sections = new Map<RequestGroup, WorklistRow[]>(
    requestGroups.map((group) => [group, []]),
  );
  let onList = 0;
  let matched = 0;
  let suppressedMissed = 0;

  for (const entry of classified) {
    const { summary, asClassified } = entry;
    const known = decided.get(summary.id);
    const state =
      known === undefined
        ? firstLook.get(summary.id)!
        : stateOf({
            ...entry,
            items: entry.items.map((item) => ({
              ...item,
              choosable: item.priced && !known.allRuledOut.has(item.id),
              chosen: (known.decisions.get(item.id)?.selected_quote_id ?? null) !== null,
              sold: (known.decisions.get(item.id)?.selling_price_per_unit ?? null) !== null,
            })),
          });
    const row: WorklistRow = {
      ...summary,
      itemCount: entry.items.length,
      progress: (entry.isOwner ? tenderProgress : yourProgress)(asClassified),
      notYetSourced: notYetSourcedCount(asClassified),
      isOwner: entry.isOwner,
      state,
      finishedAt: entry.isOwner ? (finished.get(summary.id) ?? null) : null,
    };

    // The filter reads the row rather than the Tender, because two of the four things it
    // tests — Progress, and whether anything is Not Yet Sourced — are derived above and
    // exist nowhere else. This is the same reason the filter is not a `where` clause.
    const passes = matchesFilter(row, filter, viewerId);

    if (state.group === "finished") {
      if (passes && showsFinished(filter)) sections.get("finished")!.push(row);

      continue;
    }

    onList += 1;

    if (passes) {
      matched += 1;
    } else {
      // Where the filter drops a missed submission, the reader is told rather than left
      // to not notice — and `revealMissed` is them taking that offer up. It is the only
      // thing on this screen that puts a row back, and only ever this group's.
      if (state.group !== "missed") continue;

      // Counted whether or not it was revealed, because the notice has two jobs: naming
      // what a filter hid, and naming what is on screen in spite of one. A count that
      // fell to zero on reveal would take the only way back off with it.
      suppressedMissed += 1;

      if (!filter.revealMissed) continue;

      // Deliberately not counted in `matched`, which means *survived the filter*. Two
      // Submission Missed rows next to "2 of 47" when nothing matched would be the
      // screen lying about its own arithmetic to make one sentence read better.
    }

    sections.get(state.group)!.push(row);
  }

  return {
    sections: requestGroups.map((group) => {
      // `listTenders` has settled every tie, and the sort is stable, so nothing here can
      // reorder itself between two readings.
      const rows = sections
        .get(group)!
        .sort((a, b) => dayOf(a, finished).localeCompare(dayOf(b, finished)));

      // What is over is read from the latest back.
      if (group === "with_client" || group === "finished") rows.reverse();

      return {
        group,
        tenders: group === "finished" ? rows.slice(0, finishedShown) : rows,
        total: rows.length,
      };
    }),
    total: tenders.length,
    onList,
    matched,
    suppressedMissed,
  };
}

/** What the Owner decided on one Tender, as far as its next step turns on it. */
type Decided = { decisions: Map<string, ItemDecision>; allRuledOut: Set<string> };

/**
 * The date its group is read down by: the one the row states, and for a finished Tender the day
 * it was finished, which the row states to its Owner alone.
 */
function dayOf(row: WorklistRow, finished: Map<string, string>): string {
  switch (row.state.due.kind) {
    case "prices":
      return row.internalQuoteDeadline;
    case "client":
      return row.clientSubmissionDeadline;
    case "sent":
      return row.submittedAt ?? row.clientSubmissionDeadline;
    case "finished":
      return finished.get(row.id) ?? row.submittedAt ?? row.clientSubmissionDeadline;
  }
}

/** An Item nobody has answered for yet — neither a Quote nor a No Supplier Found. */
const unanswered = { quoteCount: 0, noSupplierFoundCount: 0 };
