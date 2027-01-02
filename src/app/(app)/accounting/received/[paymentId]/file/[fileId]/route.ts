import { cookies } from "next/headers";

import { fileAnswer } from "@/lib/accounting/file-answer";
import { paymentFileAddress } from "@/lib/accounting/load";

/** The slip or the certificate of a payment that came in. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/accounting/received/[paymentId]/file/[fileId]">,
): Promise<Response> {
  return fileAnswer(await paymentFileAddress(await params, await cookies()), "file.none");
}
