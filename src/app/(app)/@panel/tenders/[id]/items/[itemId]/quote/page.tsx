import { AddQuotePanel } from "../../../../../quote-panels";

/** Adding a price, at its own address: where a reminder leads. */
export default async function Page({ params }: { params: Promise<{ id: string; itemId: string }> }) {
  return <AddQuotePanel {...await params} />;
}
