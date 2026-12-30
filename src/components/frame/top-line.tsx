import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { useTranslations } from "next-intl";

import { Mark } from "@/components/frame/mark";

/**
 * What a page's own top line says (ADR-0045).
 *
 * - `title`: the name of the place, which is the page's heading.
 * - `back`: the reader is inside something. The way back names where it goes, and `here` is
 *   what is open.
 */
export type Top =
  | {
      kind: "title";
      title: ReactNode;
      /** `false` where the page under it has a heading of its own. */
      heading?: boolean;
      /** The mark, on a phone, on the places that have nothing above them. */
      mark?: boolean;
      /** What sits at the right-hand end. */
      tools?: ReactNode;
      /** The pages of this place, on a computer. */
      tabs?: ReactNode;
      /** On a phone, what stands in place of all of this: a search in use. */
      over?: ReactNode;
    }
  | {
      kind: "back";
      href: string;
      label: string;
      here: string;
      /** Whether `here` is the page's heading. Not where the page has one of its own. */
      heading?: boolean;
      tools?: ReactNode;
    };

/**
 * **One line at the top of every page**: 44px on a computer, 52px on a phone, and never a
 * second row. A long name is cut with an ellipsis, because the page beneath says it in full.
 *
 * It stays while the page moves under it. On a computer that costs nothing, since the page
 * scrolls inside the panel; on a phone it is `sticky`.
 */
export function TopLine({ top }: { top: Top }) {
  const over = top.kind === "title" ? top.over : undefined;
  const Title = top.kind === "title" && top.heading === false ? "span" : "h1";

  return (
    <header className="bg-background border-hairline-soft sticky top-0 z-30 flex h-top shrink-0 items-center gap-2.5 border-b pr-1 pl-4 lg:static lg:gap-3 lg:pr-3 lg:pl-5">
      {top.kind === "title" ? (
        <>
          {over}
          {top.mark && !over ? <Mark className="size-5.5 lg:hidden" /> : null}
          <Title className={`${heading} text-base lg:text-sm ${over ? "max-lg:sr-only" : ""}`}>{top.title}</Title>
          {top.tabs}
        </>
      ) : (
        <Crumbs href={top.href} label={top.label} here={top.here} heading={top.heading} />
      )}
      {top.tools ? (
        <div
          className={`ml-auto flex shrink-0 items-center gap-1.5 ${over ? "max-lg:hidden" : ""}`}
        >
          {top.tools}
        </div>
      ) : null}
    </header>
  );
}

const heading = "min-w-0 truncate font-semibold";

function Crumbs({
  href,
  label,
  here,
  heading: isHeading = false,
}: {
  href: string;
  label: string;
  here: string;
  heading?: boolean;
}) {
  const t = useTranslations("nav");
  const Here = isHeading ? "h1" : "span";

  return (
    <nav aria-label={t("here")} className="flex min-w-0 flex-1 items-center gap-1.5 lg:gap-2">
      <Link
        href={href}
        prefetch={false}
        className="text-ink-faint hover:text-muted-foreground rounded-control -ml-2 flex h-11 min-w-11 max-w-[55%] shrink-0 items-center gap-0.5 pr-0.5 lg:ml-0 lg:h-7 lg:min-w-0 lg:pr-0"
      >
        <ChevronLeft aria-hidden className="size-5 shrink-0 lg:hidden" />
        <span className="min-w-0 truncate">{label}</span>
      </Link>
      <span aria-hidden className="text-ink-faint">
        /
      </span>
      <Here aria-current="page" className={heading}>
        {here}
      </Here>
    </nav>
  );
}

/** A picture-only control in the top line: 44px under a thumb, 28px under a pointer. */
export const toolClass =
  "text-muted-foreground hover:bg-hover hover:text-foreground rounded-control inline-flex size-11 shrink-0 items-center justify-center lg:size-7";
