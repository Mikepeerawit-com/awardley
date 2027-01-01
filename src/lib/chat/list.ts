import "server-only";

import { todayIn } from "@/lib/calendar-date";
import { nextMilestone } from "@/lib/digest/digest";
import {
  chatListMessage,
  type OwedLine,
  type OwnedLine,
} from "@/lib/messaging/messages";
import { everyRow } from "@/lib/supabase/in-batches";
import { createServiceClient } from "@/lib/supabase/service-client";
import { itemsOwedBy } from "@/lib/tenders/my-work";
import type { ChatReader } from "@/lib/chat/caller";

/**
 * One person's own open work, as the text a chat app shows them (ADR-0046).
 *
 * Read through the **service** client, because a chat message has no session. RLS is not the
 * boundary here and neither is the price lock: the filters below are. Every read names the
 * link's organisation, on nested rows too, and the person. None names a price.
 */
export async function chatListFor(reader: ChatReader, at: Date): Promise<string> {
  // The company's day, never the server's.
  const today = todayIn(reader.timezone, at);
  const [owed, owned] = await Promise.all([pricesOwed(reader), requestsOwned(reader, today)]);

  return chatListMessage({ locale: reader.locale, today, owed, owned }).text;
}

/** My work's own rows, counted per Tender. */
async function pricesOwed(reader: ChatReader): Promise<OwedLine[]> {
  const lines = new Map<string, OwedLine>();

  for (const { tender } of await itemsOwedBy(reader, createServiceClient())) {
    const line = lines.get(tender.id) ?? {
      reference: tender.reference,
      count: 0,
      date: tender.internal_quote_deadline,
    };

    line.count += 1;
    lines.set(tender.id, line);
  }

  return [...lines.values()];
}

/**
 * The open Tenders this person is the Owner of, each with what it is heading for.
 *
 * Read as their undecided Items with the Tender on each, so that who owns it, whether it is
 * open and when it is due are one answer. A Tender is open while any Item is undecided, which
 * is `tenderOutcome()`'s first rule, and it always has one.
 */
async function requestsOwned(reader: ChatReader, today: string): Promise<OwnedLine[]> {
  const service = createServiceClient();
  const items = await everyRow<UndecidedItem>((from, to) =>
    service
      .from("tender_items")
      .select(
        "tender:tenders!inner(id, reference, internal_quote_deadline, " +
          "client_submission_deadline, expected_decision_date, submitted_at)",
      )
      .eq("org_id", reader.orgId)
      .eq("tender.org_id", reader.orgId)
      .eq("tender.owner_user_id", reader.userId)
      .is("outcome", null)
      .order("id")
      .range(from, to)
      .overrideTypes<UndecidedItem[], { merge: false }>(),
  );
  const tenders = new Map(items.map(({ tender }) => [tender.id, tender]));

  return [...tenders.values()].map((tender) => {
    const next = nextMilestone(
      {
        submittedAt: tender.submitted_at,
        internalQuoteDeadline: tender.internal_quote_deadline,
        clientSubmissionDeadline: tender.client_submission_deadline,
        expectedDecisionDate: tender.expected_decision_date,
      },
      today,
    );

    // Null is a Bid that is out with no day to ask on. It is open all the same, and listed.
    return { reference: tender.reference, ...(next ?? { milestone: null, date: null }) };
  });
}

type UndecidedItem = {
  tender: {
    id: string;
    reference: string;
    internal_quote_deadline: string;
    client_submission_deadline: string;
    expected_decision_date: string | null;
    submitted_at: string | null;
  };
};
