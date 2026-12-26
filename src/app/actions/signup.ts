"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { getLocale } from "@/i18n/locale";
import { signIn } from "@/lib/auth/session";
import { requestSignUp, signUp, type SignupError } from "@/lib/auth/signup";
import { runInstantFromHeaders } from "@/lib/run-instant";

/**
 * The request boundary for the two signup screens, in the same shape as `signInAction`:
 * cookies, locale and the run instant are resolved here, and everything below is
 * reachable from a test without a Next request context.
 */

/**
 * What comes back on a refusal, because React resets the form on every submit. The Beta
 * Code does not — echoing a secret through a server response and back into the page is
 * exactly what `signInAction` refuses to do with a password, for the same reason.
 *
 * `sentTo` is the one success: the link is on its way to that address.
 */
export type SignupState = {
  error?: SignupError;
  sentTo?: string;
  email?: string;
  name?: string;
  organisation?: string;
  reportingCurrency?: string;
};

export async function signUpAction(
  _previous: SignupState,
  formData: FormData,
): Promise<SignupState> {
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const organisation = String(formData.get("organisation") ?? "").trim();
  const reportingCurrency = String(formData.get("reportingCurrency") ?? "").trim();
  const code = String(formData.get("code") ?? "");
  const typed = { email, name, organisation, reportingCurrency };

  if (!name || !email || !organisation || !reportingCurrency || !code) {
    return { error: "incomplete", ...typed };
  }

  // The currency is checked by `requestSignUp` itself, rather than here where only the
  // form would be covered.
  const result = await requestSignUp(
    { ...typed, code, locale: await getLocale() },
    runInstantFromHeaders(await headers()),
  );

  return result.ok ? { sentTo: result.email } : { error: result.reason, ...typed };
}

export type ConfirmSignupState = { error?: SignupError };

/** The page the emailed link opens: choose a password, and the organisation exists. */
export async function confirmSignUpAction(
  _previous: ConfirmSignupState,
  formData: FormData,
): Promise<ConfirmSignupState> {
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirmation = String(formData.get("confirmation") ?? "");

  // The app's own floor, which is higher than the platform's `minimum_password_length`
  // of 6. This is the account that can invite every other one into the organisation, so
  // it is the last place to accept the weaker of two numbers.
  if (password.length < 8) return { error: "too_short" };
  if (password !== confirmation) return { error: "mismatch" };

  const result = await signUp(
    { token, password },
    runInstantFromHeaders(await headers()),
  );

  if (!result.ok) return { error: result.reason };

  // They typed the password into this form a moment ago, so making them type it again on
  // the login screen tests nothing. `locale` is null by construction — first start-up
  // asks — so this lands on the language choice, exactly as an accepted Invite does.
  const session = await signIn({ email: result.email, password }, await cookies());

  // The organisation and the account exist either way. A sign-in that somehow fails sends
  // them to the login screen, which is a place they can act, rather than to
  // `/choose-language`, which is not public and would bounce them there anyway with
  // nothing said about why.
  if (!session.ok) redirect("/login");

  redirect("/choose-language");
}
