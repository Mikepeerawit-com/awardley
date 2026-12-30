import type { ReactNode } from "react";

import { Measure } from "@/components/ui/screen-body";

/**
 * The top of one of these pages: its name, whose it is, and what is so today. Everything
 * under it changes that, and stands below a line ({@link Ways}).
 */
export function SettingsHead({
  title,
  company,
  children,
}: {
  title: string;
  company: string;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 px-4 pt-4 pb-6 lg:px-12 lg:pt-5">
      <div>
        <h1 className="type-display break-words">{title}</h1>
        <p className="text-muted-foreground break-words">{company}</p>
      </div>
      {children ? <Measure className="flex flex-col gap-4">{children}</Measure> : null}
    </header>
  );
}

/** What can be done on the page, in at most two columns, one under the other on a phone. */
export function Ways({ children }: { children: ReactNode }) {
  return (
    <div className="border-hairline-soft grid border-t px-4 lg:grid-cols-[repeat(2,minmax(0,340px))] lg:gap-x-12 lg:px-12 lg:pt-5">
      {children}
    </div>
  );
}

export function Way({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-hairline-soft flex min-w-0 flex-col gap-1 border-t py-4 first:border-t-0 lg:border-t-0 lg:py-0">
      <h2 className="text-ink-faint text-xs">{title}</h2>
      {children}
    </section>
  );
}
