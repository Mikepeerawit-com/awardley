import { cookies } from "next/headers";

import { fileAnswer } from "@/lib/accounting/file-answer";
import { paymentFileAddress } from "@/lib/accounting/load";

/** The slip of a payment that went out. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/accounting/bills/paid/[paymentId]/file/[fileId]">,
): Promise<Response> {
  return fileAnswer(await paymentFileAddress(await params, await cookies()), "paid.noFile");
}
