import "server-only";

import { currentUser } from "@/lib/auth/session";
import { isCalendarDate, todayIn } from "@/lib/calendar-date";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import type { KnownDraft } from "@/lib/papers/draft";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { keptOrder, type TypedOrder } from "./terms";

/**
 * Writing a Purchase Order. Who may, which Items go on it, its number, and that a sent one
 * stays as it is are the database's rules (20270101050000); what is asked first here is what
 * can be said in words.
 */

export const orderProblems = [
  "not_found",
  "not_on_plan",
  "not_to_order",
  "already_ordered",
  "out_of_date",
  "changed",
  "invalid_quantity",
  "invalid_price",
  "invalid_date",
  "too_long",
  "failed",
] as const;

export type OrderProblem = (typeof orderProblems)[number];

export type OrderResult<T = object> = ({ ok: true } & T) | { ok: false; reason: OrderProblem };

/** What a page has to say of an order, to have it kept or marked as sent. */
export type AskedOrder = {
  tenderId: string;
  draft: KnownDraft;
  /** The mark of what the page showed. */
  shown: string;
  /** What its boxes were filled in from, for the first save. */
  source: string;
  typed: TypedOrder;
};

/**
 * Keep what is typed, unless another tab has changed the draft since this page read it. The first
 * save makes the draft, and only from the prices that the page showed.
 */
export async function saveOrder(
  asked: AskedOrder & { at: Date },
  store: SessionCookieStore,
): Promise<OrderResult<NonNullable<KnownDraft>>> {
  const written = await write("save_purchase_order", asked, store);

  return written.ok
    ? { ok: true, id: written.data.id!, version: written.data.version! }
    : written;
}

/**
 * The Owner's record that it went to the supplier: what the page has, kept and marked in one step.
 * Awardley sends nothing. One that was kept and then not marked answers with the draft it is now.
 */
export async function sendOrder(
  asked: AskedOrder & { at: Date },
  store: SessionCookieStore,
): Promise<OrderResult | { ok: false; reason: OrderProblem; draft: KnownDraft }> {
  const written = await write("send_purchase_order", asked, store);

  if (!written.ok) return written;

  const { answer, id, version } = written.data;

  if (answer === "sent") return { ok: true };

  return {
    ok: false,
    reason: orderProblems.find((problem) => problem === answer) ?? "failed",
    draft: id === undefined || version === undefined ? null : { id, version },
  };
}

async function write(
  how: "save_purchase_order" | "send_purchase_order",
  { tenderId, draft, shown, source, typed, at }: AskedOrder & { at: Date },
  store: SessionCookieStore,
): Promise<OrderResult<{ data: { id?: string; version?: number; answer?: string } }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "not_found" };

  const { deliverBy, supplierReference, note, deliveryPlace, vat, lines } = keptOrder(typed);

  if (lines.length === 0) return { ok: false, reason: "changed" };
  if (lines.some(({ quantity }) => quantity === null)) {
    return { ok: false, reason: "invalid_quantity" };
  }
  if (lines.some(({ unitPrice }) => unitPrice === null)) {
    return { ok: false, reason: "invalid_price" };
  }

  const supabase = createSessionClient(store);
  const { timezone } = await orgSettingsOf(caller.orgId);

  if (deliverBy !== "" && !isCalendarDate(deliverBy)) return { ok: false, reason: "invalid_date" };
  if (deliverBy !== "" && deliverBy < todayIn(timezone, at)) {
    // The one that is on the draft stays good: an order can be marked as sent days after it went.
    if (draft === null) return { ok: false, reason: "invalid_date" };

    const { data: saved, error } = await supabase
      .from("purchase_orders")
      .select("version, deliver_by")
      .match(inOrg(caller.orgId, draft.id))
      .maybeSingle();

    // Nobody is told to choose another day unless this one is known to be wrong.
    if (error !== null) return { ok: false, reason: "failed" };
    if (saved?.version !== draft.version) return { ok: false, reason: "changed" };
    if (saved.deliver_by !== deliverBy) return { ok: false, reason: "invalid_date" };
  }

  const { data, error } = await supabase.rpc(how, {
    tender: tenderId,
    purchase_order: draft?.id ?? null,
    known: draft?.version ?? null,
    shown,
    source,
    terms: {
      deliver_by: deliverBy || null,
      supplier_reference: supplierReference,
      note,
      delivery_place: deliveryPlace,
      vat,
    },
    lines: lines.map(({ itemId, quantity, unitPrice }) => ({
      item_id: itemId,
      quantity,
      unit_price: unitPrice,
    })),
  });

  return error === null ? { ok: true, data } : { ok: false, reason: problemOf(error) };
}

/** Its number is not given to another, and its Items are to be ordered again. Only the
    draft that the page showed: another tab may have typed more on it since. */
export async function deleteDraftOrder(
  { tenderId, draft }: { tenderId: string; draft: KnownDraft },
  store: SessionCookieStore,
): Promise<OrderResult> {
  const caller = await currentUser(store);

  if (!caller || draft === null) return { ok: false, reason: "not_found" };

  const { data, error } = await createSessionClient(store)
    .from("purchase_orders")
    .delete()
    .match(inOrg(caller.orgId, draft.id))
    .eq("tender_id", tenderId)
    .eq("version", draft.version)
    .select("id");

  if (error !== null) return { ok: false, reason: "failed" };

  return data.length === 1 ? { ok: true } : { ok: false, reason: "changed" };
}

function problemOf({ code, message }: { code: string; message: string }): OrderProblem {
  // Not theirs to write, or a Tender of another organisation.
  if (code === "42501" || code === "23503") return "not_found";
  // Another tab was first.
  if (code === "23505") return "already_ordered";
  if (code === "40001") return "changed";
  if (code !== "23514") return "failed";
  if (message.includes("the plan")) return "not_on_plan";

  return message.includes("not to be ordered") ? "not_to_order" : "too_long";
}
