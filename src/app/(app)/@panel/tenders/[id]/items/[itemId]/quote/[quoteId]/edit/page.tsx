import { CorrectQuotePanel } from "../../../../../../../quote-panels";

/** Correcting a price, at its own address. `?photos` opens it at the photos. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; itemId: string; quoteId: string }>;
  searchParams: Promise<{ photos?: string | string[] }>;
}) {
  const [address, asked] = await Promise.all([params, searchParams]);

  return <CorrectQuotePanel {...address} photosFirst={asked.photos !== undefined} />;
}
