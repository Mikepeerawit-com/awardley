import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";

import { AuthScreen } from "@/components/auth/auth-screen";
import { SignupConfirmForm, SignupProblem } from "@/components/auth/signup-confirm-form";
import { pendingSignUp, signupIsOpen } from "@/lib/auth/signup";
import { runInstantFromHeaders } from "@/lib/run-instant";

/**
 * Where the signup email's link lands (#227).
 *
 * **Opening it only reads.** Mail scanners follow links before their reader does, so the
 * token is spent by the form's POST and never by this GET. Public under `/signup` in the
 * proxy; the token is the lock.
 */
export default async function ConfirmSignupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations("signup");
  const { token } = await searchParams;

  const details =
    signupIsOpen() && typeof token === "string"
      ? await pendingSignUp(token, runInstantFromHeaders(await headers()))
      : null;

  if (typeof token !== "string" || details === null) {
    return (
      <AuthScreen title={t("confirm.title")}>
        <SignupProblem error={signupIsOpen() ? "link_invalid" : "closed"} />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title={t("confirm.title")}
      description={t("confirm.description", { email: details.email })}
    >
      <SignupConfirmForm token={token} details={details} />
    </AuthScreen>
  );
}
