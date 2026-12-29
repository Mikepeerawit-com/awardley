import type { Metadata } from "next";

import { JoinForm } from "@/components/auth/join-form";
import { JoinScreen } from "@/components/auth/join-screen";

/**
 * `strict-origin` keeps the token in this address from being handed to another site as a
 * `Referer`. Not `no-referrer`, which looks stricter and breaks the page: the browser then
 * posts the form with `Origin: null`, and Next refuses a Server Action whose origin is not
 * its own.
 */
export const metadata: Metadata = {
  referrer: "strict-origin",
  robots: { index: false, follow: false },
};

/**
 * What an Invite's link opens (#218). **Opening it changes nothing and asks nothing**: a
 * dead link looks the same as a good one until Join is pressed.
 *
 * Both languages at once, because whoever is reading has not chosen one yet (ADR-0011).
 */
export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token_hash } = await searchParams;
  const tokenHash = (Array.isArray(token_hash) ? token_hash[0] : token_hash) ?? "";

  return (
    <JoinScreen>
      <JoinForm tokenHash={tokenHash} />
    </JoinScreen>
  );
}
