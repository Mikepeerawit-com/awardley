import { cookies } from "next/headers";

import { paymentFileAddress } from "@/lib/accounting/load";
import { thai } from "@/lib/invoices/thai";

/** The slip or the certificate, answered with a short-lived link, as a client's PO is. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/accounting/received/[paymentId]/file/[fileId]">,
): Promise<Response> {
  const address = await paymentFileAddress(await params, await cookies());

  if (address === null) {
    return new Response(thai("accounting")("file.none"), {
      status: 404,
      headers: { ...unkept, "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new Response(null, { status: 303, headers: { ...unkept, Location: address } });
}

const unkept = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
