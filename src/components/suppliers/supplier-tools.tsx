import Link from "next/link";
import { useTranslations } from "next-intl";
import { Plus, Search, X } from "lucide-react";

import { toolClass } from "@/components/frame/top-line";
import { PanelLink } from "@/components/panel/panel-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PopDetails } from "@/components/ui/pop-details";

/** The search and "Add supplier" in the page's top line, as Client requests has its own. */
export function SupplierTools({ search }: { search: string }) {
  const t = useTranslations("suppliers");
  const list = useTranslations("tenders.filter");

  return (
    <>
      <SearchForm search={search} className="hidden w-64 lg:block" />
      <PopDetails className="group lg:hidden">
        <summary
          className={`${toolClass} group-open:bg-selected cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
        >
          <Search aria-hidden className="size-5" />
          <span className="sr-only">{list("searchSubmit")}</span>
        </summary>
        <div className="bg-popover text-popover-foreground shadow-raised absolute inset-x-0 top-full z-40 p-4">
          <SearchForm search={search} />
        </div>
      </PopDetails>
      <PanelLink href="/suppliers/new" aria-label={t("add")} className={`${toolClass} -ml-1.5 lg:hidden`}>
        <Plus aria-hidden className="size-5" />
      </PanelLink>
      <Button
        nativeButton={false}
        render={<PanelLink href="/suppliers/new" />}
        className="max-lg:hidden"
      >
        {t("add")}
      </Button>
    </>
  );
}

/** On a phone, a search in use stands in place of the page's name until it is closed. */
export function SearchInUse({ search }: { search: string }) {
  const t = useTranslations("tenders.filter");

  return (
    <div className="-ml-1 flex min-w-0 flex-1 items-center gap-1 lg:hidden">
      <SearchForm search={search} className="min-w-0 flex-1" />
      <Link href="/suppliers" prefetch={false} aria-label={t("closeSearch")} className={toolClass}>
        <X aria-hidden className="size-5" />
      </Link>
    </div>
  );
}

/** A `GET` form, so Enter is the whole of it. */
function SearchForm({ search, className }: { search: string; className?: string }) {
  const t = useTranslations("suppliers");

  return (
    <form method="get" action="/suppliers" role="search" className={className}>
      <Input
        key={search}
        type="search"
        name="q"
        defaultValue={search}
        maxLength={200}
        aria-label={t("searchLabel")}
        placeholder={t("searchPlaceholder")}
        autoComplete="off"
        enterKeyHint="search"
        className="placeholder:text-ink-faint lg:bg-field lg:h-7 lg:border-transparent lg:px-2 lg:text-xs"
      />
    </form>
  );
}
