import { cookies } from "next/headers";

import { currentUser } from "@/lib/auth/session";
import { orgSettingsOf } from "@/lib/org/org";
import { suppliersFor } from "@/lib/suppliers/load";

/**
 * Whom the price panel may name while somebody types a supplier. A question of its own and not an
 * action: actions wait for each other, and a letter typed since makes the last answer worthless.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/tenders/[id]/items/[itemId]/suppliers">,
) {
  const store = await cookies();
  const user = await currentUser(store);

  if (!user) return new Response(null, { status: 401 });

  const { itemId } = await params;
  const { timezone } = await orgSettingsOf(user.orgId);
  const typed = (new URL(request.url).searchParams.get("typed") ?? "").slice(0, 200);

  return Response.json(await suppliersFor({ itemId, typed, timezone }, store), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
