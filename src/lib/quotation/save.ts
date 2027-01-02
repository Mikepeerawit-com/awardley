import "server-only";

import { currentUser } from "@/lib/auth/session";
import { isCalendarDate, plusDays, todayIn } from "@/lib/calendar-date";
import { inOrg } from "@/lib/org/in-org";
import { orgSettingsOf } from "@/lib/org/org";
import type { VatChoice } from "@/lib/papers/figures";
import type { PaperParty } from "@/lib/papers/paper";
import { createSessionClient, type SessionCookieStore } from "@/lib/supabase/session-client";

import { goodForDays, termsOf, type QuotationNow } from "./load";
import { isSameClient, keptTerms, type TypedTerms } from "./terms";

/**
 * Writing a quotation. Who may, its number, and that a sent one stays as it is are the
 * database's rules (20270101040000); what is asked first here is what can be said in words.
 */

export const quotationProblems = [
  "not_found",
  "changed",
  "already_sent",
  "nothing_on_it",
  "invalid_discount",
  "discount_too_large",
  "invalid_date",
  "too_long",
  "failed",
] as const;

export type QuotationProblem = (typeof quotationProblems)[number];

export type QuotationResult<T = object> =
  ({ ok: true } & T) | { ok: false; reason: QuotationProblem };

/** The draft a page was filled in from. Null before the first save, which numbers it. */
export type KnownDraft = { id: string; version: number } | null;

/**
 * Keep what is typed, unless another tab has changed the draft since this page read it, or the
 * request is for somebody else by now: what was typed was for the client on the page.
 */
export async function saveQuotation(
  {
    tenderId,
    draft,
    clientName,
    terms,
    at,
  }: {
    tenderId: string;
    draft: KnownDraft;
    /** As the page had it. The write itself is refused when the request has another by then. */
    clientName: string;
    terms: TypedTerms;
    at: Date;
  },
  store: SessionCookieStore,
): Promise<QuotationResult<{ id: string; version: number }>> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "not_found" };

  const kept = keptTerms(terms);
  const { timezone } = await orgSettingsOf(caller.orgId);

  if (kept === null) return { ok: false, reason: "invalid_discount" };
  if (!isCalendarDate(kept.goodUntil) || kept.goodUntil < todayIn(timezone, at)) {
    return { ok: false, reason: "invalid_date" };
  }
  if (kept.note.length > 2000) return { ok: false, reason: "too_long" };

  const typed = {
    discount: kept.discount,
    good_until: kept.goodUntil,
    note: kept.note,
    vat: kept.vat,
    request_client: clientName,
  };
  const quotations = createSessionClient(store).from("quotations");
  const { data, error } = await (draft === null
    ? quotations
        .insert({ org_id: caller.orgId, tender_id: tenderId, ...typed })
        .select("id, version")
    : quotations
        .update(typed)
        .match(inOrg(caller.orgId, draft.id))
        .eq("tender_id", tenderId)
        .eq("version", draft.version)
        .is("sent_at", null)
        .select("id, version"));

  if (error !== null) return { ok: false, reason: problemOf(error) };

  // Changed, sent or deleted in another tab.
  return data.length === 1
    ? { ok: true, id: data[0].id, version: data[0].version }
    : { ok: false, reason: "changed" };
}

/**
 * The Owner's record that it went to the client. Awardley sends nothing. The request is marked
 * as sent in the same write, unless it was.
 */
export async function sendQuotation(
  { draft, shown }: { draft: { id: string; version: number }; shown: string },
  store: SessionCookieStore,
): Promise<QuotationResult> {
  const { data, error } = await createSessionClient(store).rpc("send_quotation", {
    quotation: draft.id,
    shown,
    typed: draft.version,
  });

  if (error !== null) return { ok: false, reason: "failed" };

  return data === "sent"
    ? { ok: true }
    : {
        ok: false,
        reason: quotationProblems.find((problem) => problem === data) ?? "failed",
      };
}

/**
 * Change a quotation that was sent: a new draft with a number of its own, which begins with
 * what was typed on that one. It stays as it is, and is marked as replaced when this is sent.
 */
export async function changeSentQuotation(
  { tenderId, quotationId, at }: { tenderId: string; quotationId: string; at: Date },
  store: SessionCookieStore,
): Promise<QuotationResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "not_found" };

  const supabase = createSessionClient(store);
  const [{ timezone }, { data: tender }, { data: sent }] = await Promise.all([
    orgSettingsOf(caller.orgId),
    supabase
      .from("tenders")
      .select("client_name")
      .match(inOrg(caller.orgId, tenderId))
      .maybeSingle(),
    supabase
      .from("quotations")
      .select("discount, good_until, note, vat, request_client")
      .match(inOrg(caller.orgId, quotationId))
      .eq("tender_id", tenderId)
      .not("sent_at", "is", null)
      .is("replaced_by_id", null)
      .maybeSingle()
      .overrideTypes<
        {
          discount: number;
          good_until: string;
          note: string;
          vat: VatChoice;
          request_client: string;
        },
        { merge: false }
      >(),
  ]);

  if (tender === null) return { ok: false, reason: "not_found" };
  if (sent === null) return { ok: false, reason: "changed" };

  // What was told to one client is not told to the next. It can still be read on the sent one.
  const note = isSameClient(sent.request_client, tender.client_name) ? sent.note : "";
  const begin = (discount: string) =>
    saveQuotation(
      {
        tenderId,
        draft: null,
        clientName: tender.client_name,
        terms: {
          ...termsOf(sent),
          note,
          discount,
          goodUntil: plusDays(todayIn(timezone, at), goodForDays),
        },
        at,
      },
      store,
    );
  const begun = await begin(termsOf(sent).discount);

  // The prices have come down below it since. The box then says 0.00, to be typed again.
  return !begun.ok && begun.reason === "discount_too_large" ? begin("0") : begun;
}

/** Its number is not given to another. Only the draft that the page showed: another tab may have
    typed more on it since. */
export async function deleteDraftQuotation(
  { tenderId, draft }: { tenderId: string; draft: KnownDraft },
  store: SessionCookieStore,
): Promise<QuotationResult> {
  const caller = await currentUser(store);

  if (!caller || draft === null) return { ok: false, reason: "not_found" };

  const { data, error } = await createSessionClient(store)
    .from("quotations")
    .delete()
    .match(inOrg(caller.orgId, draft.id))
    .eq("tender_id", tenderId)
    .eq("version", draft.version)
    .select("id");

  if (error !== null) return { ok: false, reason: "failed" };

  return data.length === 1 ? { ok: true } : { ok: false, reason: "changed" };
}

/** The client a page named, and what the company knew of it when the page was read. */
export type KnownClient = { name: string; id: string | null; version: number | null };

/**
 * What a paper says of this request's client, kept for the company under the client's name.
 * Only for the client that was on the page, and only over what the page showed.
 */
export async function saveClientDetails(
  { tenderId, known, client }: { tenderId: string; known: KnownClient; client: PaperParty },
  store: SessionCookieStore,
): Promise<QuotationResult> {
  const caller = await currentUser(store);

  if (!caller) return { ok: false, reason: "not_found" };

  const supabase = createSessionClient(store);
  const [{ data: now }, { data: tender }] = await Promise.all([
    supabase.rpc("quotation_now", { tender: tenderId }),
    supabase
      .from("tenders")
      .select("client_name")
      .match(inOrg(caller.orgId, tenderId))
      .maybeSingle(),
  ]);

  if (now === null || tender === null) return { ok: false, reason: "not_found" };

  const details = {
    legal_name: client.name.trim(),
    address: client.address.trim(),
    tax_number: client.taxNumber.trim(),
    branch: client.branch.trim(),
  };
  // The request is for somebody else by now, or a colleague has filled this one in.
  if (
    tender.client_name.trim() !== known.name.trim() ||
    (now as QuotationNow).client_id !== known.id
  ) {
    return { ok: false, reason: "changed" };
  }

  const clients = supabase.from("clients");
  const { data, error } =
    known.id === null
      ? await clients
          .insert({
            org_id: caller.orgId,
            name: known.name.trim(),
            ...details,
          })
          .select("id")
      : await clients
          .update(details)
          .match(inOrg(caller.orgId, known.id))
          .eq("version", known.version ?? 0)
          .select("id");

  if (error !== null) return { ok: false, reason: problemOf(error) };

  return data.length === 1 ? { ok: true } : { ok: false, reason: "changed" };
}

function problemOf({ code, message }: { code: string; message: string }): QuotationProblem {
  // Not theirs to write, or a Tender of another organisation.
  if (code === "42501" || code === "23503") return "not_found";
  // Somebody, or another tab, was first.
  if (code === "23505" || code === "PT409") return "changed";
  if (code !== "23514") return "failed";

  return message.includes("discount") ? "discount_too_large" : "too_long";
}
