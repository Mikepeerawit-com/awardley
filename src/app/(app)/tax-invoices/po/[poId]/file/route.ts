import { cookies } from "next/headers";

import { savedFileAddress } from "@/lib/invoices/load";
import { thai } from "@/lib/invoices/thai";

/** The client's own PO, answered with a short-lived link, as a request's files are. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/tax-invoices/po/[poId]/file">,
): Promise<Response> {
  const { poId } = await params;
  const address = await savedFileAddress(poId, await cookies());

  if (address === null) {
    return new Response(thai("taxInvoices")("issued.noFile"), {
      status: 404,
      headers: { ...unkept, "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new Response(null, { status: 303, headers: { ...unkept, Location: address } });
}

const unkept = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
