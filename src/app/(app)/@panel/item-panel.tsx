import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { PanelRoute } from "@/components/panel/panel-route";
import { AddTenderItemsForm, EditTenderItemForm } from "@/components/tenders/tender-item-forms";
import { currentUser } from "@/lib/auth/session";
import { listReferenceImages } from "@/lib/images/reference-images";
import { listMembers } from "@/lib/org/members";
import { pricesThatGo } from "@/lib/tenders/goes-with-item";
import { getTender } from "@/lib/tenders/tenders";

/** The same reads as the edit page. Only the Item being edited crosses into the
 * panel, with what this reader would be told before removing it. */
export async function ItemPanel({ id, itemId }: { id: string; itemId?: string }) {
  const store = await cookies();
  const user = await currentUser(store);
  if (!user) redirect("/login");

  const tender = await getTender(id, user.orgId, store);
  if (!tender) notFound();

  const brief = { reference: tender.reference, client: tender.clientName };
  if (itemId === undefined) {
    return (
      <PanelRoute orgId={user.orgId}>
        <AddTenderItemsForm
          tenderId={tender.id}
          takenCodes={tender.items.flatMap((item) => item.materialCode ?? [])}
          panel={{ ...brief, number: tender.items.length }}
        />
      </PanelRoute>
    );
  }

  const index = tender.items.findIndex((item) => item.id === itemId);
  if (index < 0) notFound();
  const item = tender.items[index];
  const [pictures, prices] = await Promise.all([
    listReferenceImages(id, store),
    listMembers(user.orgId).then((members) =>
      pricesThatGo(
        { id: tender.id, ownerUserId: tender.ownerUserId, items: [item] },
        members,
        user.id,
        store,
      ),
    ),
  ]);

  return (
    <PanelRoute orgId={user.orgId}>
      <EditTenderItemForm
        key={item.id}
        tenderId={tender.id}
        item={item}
        members={[]}
        callerId={user.id}
        isOwner={tender.ownerUserId === user.id}
        prices={prices === null ? null : (prices.get(item.id) ?? [])}
        pictureCount={pictures.filter((picture) => picture.tenderItemId === item.id).length}
        removable={tender.items.length > 1}
        panel={{ ...brief, number: index + 1 }}
      />
    </PanelRoute>
  );
}
