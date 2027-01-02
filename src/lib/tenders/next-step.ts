import { isOffered, tenderOutcome, type ItemOutcome, type TenderOutcome } from "@/lib/tenders/outcome";

/**
 * **What a client request asks of the person reading it**, worked out once and drawn twice:
 * by the list, and at the head of the request's own page (ADR-0045).
 *
 * Arithmetic over what the loaders already hand that reader, and nothing stored. **It counts
 * two different things by who is reading**: the Owner's count is everybody's work, because
 * comparing it is theirs (ADR-0020), and anybody else's is their own Items alone. So nobody
 * who does not own a Tender can read off it whether a colleague has found a price.
 */

/** An Item as the reader may know it. */
export type StepItem = {
  id: string;
  outcome: ItemOutcome | null;
  /** The people finding its prices, by id: somebody who has left is still among them. */
  finders: string[];
  /** To the Owner, whether anybody has added a price. To anybody else, whether they have. */
  priced: boolean;
  /**
   * One of its prices is not ruled out, so there is something to choose. The Owner's, as below;
   * absent where nobody has looked yet, and then a price is taken for one to choose.
   */
  choosable?: boolean;
  /** The same, of "No supplier found". */
  noSupplier: boolean;
  /** The Owner has chosen a price. Never told to anybody else, and so absent. */
  chosen?: boolean;
  /** It has a selling price. As above. */
  sold?: boolean;
};

/**
 * **No price yet**: nobody has given one or said that there is no supplier, the client has not
 * answered for the Item, and the prices have not gone out. The one rule for it, asked by the
 * next step, by the box that asks people for the whole list, and by the save behind that box.
 */
export function needsPrice(
  submittedAt: string | null,
  { outcome, priced, noSupplier }: Pick<StepItem, "outcome" | "priced" | "noSupplier">,
): boolean {
  return submittedAt === null && outcome === null && !priced && !noSupplier;
}

export type StepRequest = {
  submittedAt: string | null;
  /** Both `yyyy-mm-dd`, compared against a `today` in the same shape. */
  internalQuoteDeadline: string;
  clientSubmissionDeadline: string;
  items: StepItem[];
  /** An Item of it is missing above, because two reads of one request did not agree. */
  incomplete?: boolean;
};

/**
 * What is known of the price sheet: there is one to make, the plan has none, or it could not be
 * read. The last is not the second: what was not read may be a missing price.
 */
export type PriceSheetRead = "yes" | "no" | "unread";

export type StepReader = {
  id: string | null;
  isOwner: boolean;
  priceSheet: PriceSheetRead;
  /**
   * Everybody still in the company, by id, because nobody else can answer. A list without the
   * reader in it was not read, and then nobody is taken to have left.
   */
  members?: ReadonlySet<string>;
};

/** In the order the list draws them. */
export const requestGroups = [
  "missed",
  "needs_you",
  "waiting",
  "with_client",
  "finished",
] as const;

export type RequestGroup = (typeof requestGroups)[number];

/** Every `items` is a list of ids, in the order the client gave them. */
export type NextStep =
  /**
   * The Owner's: nobody who is still here has been asked for these. `several` where more than
   * one Item has no price yet, whoever is on it: people are then picked once for all of them.
   */
  | { kind: "ask"; items: string[]; several: boolean }
  /** Anybody's: the reader still owes these a price or a "No supplier found". */
  | { kind: "add"; items: string[] }
  /** The Owner's: the day for prices has passed and these people have not answered. */
  | { kind: "ask_again"; items: string[]; people: string[] }
  | { kind: "wait"; items: string[]; people: string[] }
  /** Each of these has a price that can be chosen. */
  | { kind: "choose"; items: string[] }
  /** Every price for these is ruled out, and nothing else is left to choose. */
  | { kind: "all_ruled_out"; items: string[] }
  /** Nobody found a supplier, and there is nothing left to choose. */
  | { kind: "no_supplier"; items: string[] }
  /** Won or lost, says the client's answer, and nobody has recorded a price for them. */
  | { kind: "answered_unpriced"; items: string[] }
  /**
   * Every price is chosen, and the quotation is to be made. One Item with a selling price is
   * enough for it: the quotation leaves the rest off and says which. `unsold` are the Items to
   * price first, which is all of them or none.
   */
  | { kind: "price_sheet"; unsold: string[] }
  /** Every price is chosen, on a plan without a price sheet to send anybody to. */
  | { kind: "chosen" }
  /** Whether anything is still missing could not be read, so nobody is told to send. */
  | { kind: "unread" }
  /** Sent. `items` are the ones the client has not answered for. */
  | { kind: "client"; items: string[]; total: number }
  | { kind: "result"; outcome: TenderOutcome; won: number; offered: number }
  /** Not the reader's to move on: whose it is. */
  | { kind: "owner" };

export type RequestState = {
  group: RequestGroup;
  step: NextStep;
  /** Of the Items still on offer. `null` where the reader has none of their own to count. */
  count: { priced: number; total: number } | null;
  /** The date that matters now, and whether it has gone by with the work undone. */
  due: { kind: "prices" | "client" | "sent" | "finished"; late: boolean };
  ring: "new" | "open" | "chosen" | "sent" | "done" | "none";
};

export function requestState(
  request: StepRequest,
  reader: StepReader,
  today: string,
): RequestState {
  const { items } = request;
  const incomplete = request.incomplete ?? false;
  // An Item nobody could read may still be open.
  const outcome = incomplete ? null : tenderOutcome(items);
  const mine = (item: StepItem) => reader.id !== null && item.finders.includes(reader.id);
  const counted = items.filter((item) => isOffered(item) && (reader.isOwner || mine(item)));
  const count =
    counted.length === 0
      ? null
      : { priced: counted.filter((item) => item.priced).length, total: counted.length };

  if (outcome !== null) {
    return {
      group: "finished",
      step: reader.isOwner ? result(items, outcome) : { kind: "owner" },
      count,
      due: { kind: "finished", late: false },
      ring: "done",
    };
  }

  const live = items.filter((item) => item.outcome === null);

  if (request.submittedAt !== null) {
    return {
      group: "with_client",
      step: !reader.isOwner
        ? { kind: "owner" }
        : live.length === 0
          ? { kind: "unread" }
          : { kind: "client", items: ids(live), total: items.length },
      count,
      due: { kind: "sent", late: false },
      ring: "sent",
    };
  }

  const unanswered = live.filter(
    (item) => needsPrice(request.submittedAt, item) && (reader.isOwner || mine(item)),
  );
  const pricesLate = unanswered.length > 0 && request.internalQuoteDeadline < today;
  // One answer recorded means somebody has looked at it since: ADR-0007.
  const missed =
    request.clientSubmissionDeadline < today && items.every((item) => item.outcome === null);
  const { members } = reader;
  const here =
    reader.id !== null && members?.has(reader.id)
      ? (item: StepItem) => ({ ...item, finders: item.finders.filter((id) => members.has(id)) })
      : (item: StepItem) => item;
  const step = reader.isOwner
    ? ownersStep(
        items,
        unanswered.map(here),
        mine,
        pricesLate,
        incomplete ? "unread" : reader.priceSheet,
      )
    : unanswered.length > 0
      ? ({ kind: "add", items: ids(unanswered) } as const)
      : ({ kind: "owner" } as const);

  return {
    group: missed ? "missed" : isWaiting(step) ? "waiting" : "needs_you",
    step,
    count,
    due: missed
      ? { kind: "client", late: true }
      : unanswered.length > 0
        ? { kind: "prices", late: pricesLate }
        : { kind: "client", late: false },
    ring:
      count === null
        ? "none"
        : reader.isOwner && items.every((item) => item.finders.length === 0 && !item.priced)
          ? "new"
          : counted.every((item) => item.chosen === true)
            ? "chosen"
            : "open",
  };
}

/**
 * What only the reader can move on comes before what somebody else can. The finders of
 * `unanswered` are the ones who can still answer.
 *
 * Prices are asked for while the client has not answered for an Item. What has to be chosen and
 * sold is every Item on offer, answered for or not: the price sheet has a line for each of them.
 */
function ownersStep(
  items: StepItem[],
  unanswered: StepItem[],
  mine: (item: StepItem) => boolean,
  late: boolean,
  priceSheet: PriceSheetRead,
): NextStep {
  const unasked = unanswered.filter((item) => item.finders.length === 0);
  if (unasked.length > 0) {
    return { kind: "ask", items: ids(unasked), several: unanswered.length > 1 };
  }

  const yours = unanswered.filter(mine);
  if (yours.length > 0) return { kind: "add", items: ids(yours) };

  if (unanswered.length > 0) {
    return {
      kind: late ? "ask_again" : "wait",
      items: ids(unanswered),
      people: [...new Set(unanswered.flatMap((item) => item.finders))],
    };
  }

  const offered = items.filter(isOffered);
  const undecided = offered.filter((item) => item.priced && item.chosen !== true);
  const choosable = undecided.filter((item) => item.choosable !== false);
  if (choosable.length > 0) return { kind: "choose", items: ids(choosable) };
  if (undecided.length > 0) return { kind: "all_ruled_out", items: ids(undecided) };

  const [unfound, answered] = [true, false].map((live) =>
    offered.filter((item) => !item.priced && (item.outcome === null) === live),
  );
  if (unfound.length > 0) return { kind: "no_supplier", items: ids(unfound) };
  if (answered.length > 0) return { kind: "answered_unpriced", items: ids(answered) };

  // A Tender always has an Item, so one with nothing on offer here was not read whole.
  if (offered.length === 0) return { kind: "unread" };

  switch (priceSheet) {
    case "yes":
      return {
        kind: "price_sheet",
        unsold: offered.some((item) => item.sold === true) ? [] : ids(offered),
      };
    case "no":
      return { kind: "chosen" };
    case "unread":
      return { kind: "unread" };
  }
}

function result(items: StepItem[], outcome: TenderOutcome): NextStep {
  return {
    kind: "result",
    outcome,
    won: items.filter((item) => item.outcome === "won").length,
    offered: items.filter(isOffered).length,
  };
}

function isWaiting(step: NextStep): boolean {
  return step.kind === "wait" || step.kind === "owner";
}

function ids(items: StepItem[]): string[] {
  return items.map((item) => item.id);
}
