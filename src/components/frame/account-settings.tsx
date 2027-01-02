"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { Check, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { signOutAction } from "@/app/actions/auth";
import { switchOrg } from "@/app/actions/org";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeSwitcher } from "@/components/theme-switcher";
import type { HeldOrg } from "@/lib/org/active-org";
import type { ThemeChoice } from "@/lib/theme/config";

/** Who is signed in, and what the frame round the page needs to know about them. */
export type Account = {
  name: string;
  /** Every organisation this person holds a live Membership in, and no other. */
  orgs: HeldOrg[];
  activeOrgId: string;
  isOrgAdmin: boolean;
  theme: ThemeChoice;
  /** Whether Settings has the WeChat row for them (ADR-0046). Only the menu asks. */
  hasWechat?: boolean;
  /**
   * The way to the tax invoices for somebody who may use them, under its own name in Thai.
   * `only` is the accountant, who has nothing else (ADR-0049).
   */
  invoices?: { label: string; only: boolean } | null;
};

/**
 * **What this app is set to for one person**: which company they are looking at, the
 * language, light or dark, and the way out (ADR-0045).
 *
 * One component drawn in two places, because they are the same four settings: `menu` is what
 * opens from the name at the foot of the side menu on a computer, `page` is the first part
 * of Settings, which is where a phone has them.
 */
export function AccountSettings({
  account,
  variant,
  children,
}: {
  account: Account;
  variant: "menu" | "page";
  /** More rows of the same kind, above the way out. */
  children?: ReactNode;
}) {
  const t = useTranslations();

  if (variant === "menu") {
    return (
      <>
        <Companies account={account} variant="menu" />
        <Line />
        <div className="flex h-9 items-center justify-between gap-3 pr-1 pl-2">
          <span aria-hidden className="text-muted-foreground">
            {t("localeSwitcher.label")}
          </span>
          <LocaleSwitcher size="sm" />
        </div>
        <div className="flex h-9 items-center justify-between gap-3 pr-1 pl-2">
          <span aria-hidden className="text-muted-foreground">
            {t("themeSwitcher.label")}
          </span>
          <ThemeSwitcher current={account.theme} size="sm" />
        </div>
        {children}
        <Line />
        <form action={signOutAction}>
          <button type="submit" className={menuRow}>
            {t("nav.signOut")}
          </button>
        </form>
      </>
    );
  }

  return (
    <>
      <Companies account={account} variant="page" />
      <div className={`${pageRow} border-hairline-soft border-t`}>
        <span aria-hidden>{t("localeSwitcher.label")}</span>
        <LocaleSwitcher />
      </div>
      <div className={`${pageRow} border-hairline-soft border-t`}>
        <span aria-hidden>{t("themeSwitcher.label")}</span>
        <ThemeSwitcher current={account.theme} />
      </div>
      {children}
      <form action={signOutAction} className="border-hairline-soft border-t">
        <button type="submit" className={`${pageRow} hover:bg-hover w-full text-left`}>
          {t("nav.signOut")}
        </button>
      </form>
    </>
  );
}

/** A row of the menu that is pressed as a whole. */
export const menuRow =
  "hover:bg-hover flex min-h-7 w-full min-w-0 items-center justify-between gap-2 rounded-[4px] px-2 text-left";

/** A row of Settings: the full width of the page, and tall enough for a thumb. */
export const pageRow =
  "flex min-h-13 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-0.5 lg:min-h-10 lg:px-12";

function Line() {
  return <div role="separator" className="bg-hairline-soft -mx-1 my-1 h-px" />;
}

/**
 * The companies this person belongs to, with the one they are looking at ticked.
 *
 * **It is drawn for somebody with one company too**, as a line rather than a button: it is
 * where the app says whose client requests these are. The company already open is never a
 * button, because pressing it would do nothing.
 *
 * **The keyboard stays on the company that was pressed.** While it is being opened the
 * buttons say they are busy rather than being disabled, which would drop it (see
 * {@link Segment}); and once it is open its line takes the keyboard over from the button it
 * has replaced, so that Tab and Escape carry on from there.
 */
function Companies({ account, variant }: { account: Account; variant: "menu" | "page" }) {
  const t = useTranslations("orgSwitcher");
  const [isPending, startTransition] = useTransition();
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const headingId = useId();
  const open = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    // Not from somebody who has gone on to something else in the meantime.
    if (switchingTo !== account.activeOrgId || document.activeElement !== document.body) return;

    open.current?.focus({ preventScroll: true });
  }, [switchingTo, account.activeOrgId]);

  const tick = <Check aria-hidden className="size-5 shrink-0 lg:size-4" />;
  const row = variant === "menu" ? menuRow : `${pageRow} w-full text-left`;

  return (
    <div>
      <h3
        id={headingId}
        className={
          variant === "menu"
            ? "text-ink-faint px-2 py-1 text-xs"
            : "text-ink-faint px-4 pt-3 text-xs leading-5 lg:px-12"
        }
      >
        {t("label")}
      </h3>
      <ul aria-labelledby={headingId}>
        {account.orgs.map((org, index) => (
          <li
            key={org.id}
            className={
              variant === "page" && index > 0 ? "border-hairline-soft border-t" : undefined
            }
          >
            {org.id === account.activeOrgId ? (
              <span
                ref={open}
                tabIndex={-1}
                aria-current="true"
                className={row.replace("hover:bg-hover ", "")}
              >
                {variant === "menu" ? tick : null}
                <span className="min-w-0 flex-1 break-words">{org.name}</span>
                {variant === "page" ? tick : null}
              </span>
            ) : (
              <button
                type="button"
                aria-disabled={isPending || undefined}
                className={`${row} hover:bg-hover aria-disabled:text-ink-faint`}
                onClick={() => {
                  if (isPending) return;

                  setSwitchingTo(org.id);
                  startTransition(() => switchOrg(org.id));
                }}
              >
                <span className={variant === "menu" ? "min-w-0 flex-1 break-words pl-6" : "min-w-0 flex-1 break-words"}>
                  {org.name}
                </span>
                {isPending && switchingTo === org.id ? (
                  <Loader2 aria-hidden className="size-4 shrink-0 animate-spin" />
                ) : null}
              </button>
            )}
          </li>
        ))}
      </ul>
      <span role="status" className="sr-only">
        {isPending ? t("switching") : ""}
      </span>
    </div>
  );
}
