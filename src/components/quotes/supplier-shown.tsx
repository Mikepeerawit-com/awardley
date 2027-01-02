/**
 * Whose name the field of the supplier was shown with, posted beside it. A price is saved to them
 * for as long as that name stands there, also when a colleague has renamed them since, and the
 * name is sent along because it can be changed before the page has its scripts.
 */
export function SupplierShown({ supplier }: { supplier: { id: string; name: string } | null }) {
  return (
    <>
      <input type="hidden" name="supplierId" value={supplier?.id ?? ""} />
      <input type="hidden" name="supplierShownAs" value={supplier?.name ?? ""} />
    </>
  );
}
