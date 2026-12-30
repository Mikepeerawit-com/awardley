import { ClientRequest } from "./client-request";

/**
 * One client request. The address says which item to open (`item`) and whose box of people to
 * open (`people`), which is how the work list's buttons lead to where the step is done.
 */
export default async function TenderPage({ params, searchParams }: PageProps<"/tenders/[id]">) {
  const [{ id }, asked] = await Promise.all([params, searchParams]);

  return <ClientRequest id={id} item={one(asked.item)} people={one(asked.people)} />;
}

function one(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}
