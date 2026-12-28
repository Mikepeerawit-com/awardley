import { cookies } from "next/headers";

import { getLocale } from "@/i18n/locale";
import { openTenderFile } from "@/lib/files/tender-files";
import { cannotOpenFile } from "@/lib/files/words";

/**
 * Opening a file: `/tenders/<id>/files/<fileId>`, answered with a short-lived link.
 *
 * The link is made at the tap and not when the Tender is drawn, so a page left open all
 * morning still works and somebody Disabled since is refused. The file itself is served
 * from Storage's address and never from the app's.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/tenders/[id]/files/[fileId]">,
): Promise<Response> {
  const { id, fileId } = await params;
  const result = await openTenderFile({ tenderId: id, fileId }, await cookies());

  if (!result.ok) {
    // One answer for every refusal, so it says nothing about files somebody may not see.
    return new Response(cannotOpenFile(await getLocale()), {
      status: 404,
      headers: { ...unkept, "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new Response(null, { status: 303, headers: { ...unkept, Location: result.url } });
}

const unkept = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
