import "server-only";

import { thai } from "@/lib/invoices/thai";

/** A paper of a payment, answered with a short-lived link, as a client's PO is. */
export function fileAnswer(
  address: string | null,
  none: "file.none" | "paid.noFile",
): Response {
  if (address === null) {
    return new Response(thai("accounting")(none), {
      status: 404,
      headers: { ...unkept, "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new Response(null, { status: 303, headers: { ...unkept, Location: address } });
}

const unkept = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
