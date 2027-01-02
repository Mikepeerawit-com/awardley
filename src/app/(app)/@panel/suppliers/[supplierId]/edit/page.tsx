import { SupplierPanel } from "../../../supplier-panel";

/** `?for=order` is from an order, which is about what a paper says of them. */
export default async function Page({
  params,
  searchParams,
}: PageProps<"/suppliers/[supplierId]/edit">) {
  const [{ supplierId }, asked] = await Promise.all([params, searchParams]);

  return <SupplierPanel supplierId={supplierId} openMore={asked.for === "order"} />;
}
