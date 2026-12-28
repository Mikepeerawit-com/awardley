import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";

import { createSessionClient } from "@/lib/supabase/session-client";

/**
 * Where the invite link lands.
 *
 * **An Invite is not verified here** (#218). Opening the link only shows
 * `/auth/confirm/join`, and pressing Join there verifies the Invite. The address in the
 * email stays the one it always was, so Invites already sent still work.
 *
 * The page is one level down because it cannot be here: a page may not write cookies
 * while rendering, which the other link types need, and may not share a folder with a
 * route handler.
 *
 * For every other type the exchange happens here on the server and the resulting session
 * is written with `Set-Cookie`. The link carries a `token_hash` in the query string, not
 * tokens in the fragment: a fragment never reaches a server at all, so handling it would
 * take client-side script, and a session persisted from script is one WebKit clears after
 * 7 idle days — which for a reminder-driven app is most of the time.
 *
 * This also has to work inside the WeCom in-app webview, because that is where every
 * reminder link lands and there is no way out of it into Safari. A plain server
 * redirect is the most boring thing that can possibly work there, which is the point.
 */
export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  if (type === "invite") return toJoinPage(tokenHash);

  if (!tokenHash || !type) {
    redirect("/login?error=link");
  }

  const store = await cookies();
  const { error } = await createSessionClient(store).auth.verifyOtp({
    type,
    token_hash: tokenHash,
  });

  if (error) {
    // Expired, already used, or tampered with. The invitee cannot fix any of those
    // themselves and there is no reset flow to send them into, so the login page says
    // to ask the Org Admin for a fresh invite.
    redirect("/login?error=link");
  }

  redirect("/set-password");
}

/**
 * A `Response` rather than `redirect()`, for the two headers: the token is in this
 * address, so it is neither handed to another site as a referrer nor kept by a
 * cache.
 */
function toJoinPage(tokenHash: string | null): Response {
  const query = tokenHash ? `?${new URLSearchParams({ token_hash: tokenHash })}` : "";

  return new Response(null, {
    status: 307,
    headers: {
      Location: `/auth/confirm/join${query}`,
      "Referrer-Policy": "strict-origin",
      "Cache-Control": "no-store",
    },
  });
}
