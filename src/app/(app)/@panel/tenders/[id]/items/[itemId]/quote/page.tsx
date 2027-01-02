import { AddQuotePanel } from "../../../../../quote-panels";

/** Adding a price, at its own address: where a reminder leads, and a supplier that was asked. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; itemId: string }>;
  searchParams: Promise<{ supplier?: string | string[] }>;
}) {
  const { supplier } = await searchParams;

  return (
    <AddQuotePanel
      {...await params}
      supplierId={typeof supplier === "string" ? supplier : undefined}
    />
  );
}
