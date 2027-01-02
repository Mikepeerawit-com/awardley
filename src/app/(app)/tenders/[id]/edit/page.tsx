import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PageOrg } from "@/components/frame/page-org";
import { Screen } from "@/components/screen";
import { Measure } from "@/components/ui/screen-body";
import { Section } from "@/components/ui/section";
import { EditTenderForm } from "@/components/tenders/edit-tender-form";
import { ReferenceImageGallery } from "@/components/tenders/reference-image-gallery";
import { ReferenceImageUploader } from "@/components/tenders/reference-image-uploader";
import {
  AddTenderItemsForm,
  EditTenderItemForm,
} from "@/components/tenders/tender-item-forms";
import { currentUser } from "@/lib/auth/session";
import { listReferenceImages } from "@/lib/images/reference-images";
import { listMembers, ownerOptions } from "@/lib/org/members";
import { orgSettingsOf } from "@/lib/org/org";
import { referenceImageCap, remainingUnderCap } from "@/lib/plan/plan";
import { pricesThatGo } from "@/lib/tenders/goes-with-item";
import { getTender, mayHandOver } from "@/lib/tenders/tenders";

export default async function EditTenderPage({
  params,
  searchParams,
}: PageProps<"/tenders/[id]/edit">) {
  const { id } = await params;
  // The Item somebody pressed "Edit item" on, whose fold is then the open one.
  const { item: asked } = await searchParams;
  const store = await cookies();
  const user = await currentUser(store);

  if (!user) redirect("/login");

  // Three reads that never needed each other. `listReferenceImages` was written as
  // `tender.id`, which reads like a dependency on the Tender having come back; it is the
  // `id` out of the params either way, so all three start together. The cost is the
  // reads still happening when there is no such Tender — they come back empty through
  // RLS and are thrown away, which is one wasted trip on the mistaken link in exchange
  // for two removed from every real edit.
  const tenderRead = getTender(id, user.orgId, store);
  const membersRead = listMembers(user.orgId);
  const [tender, members, referenceImages, settings, prices] = await Promise.all([
    tenderRead,
    membersRead,
    listReferenceImages(id, store),
    // A fourth, for the plan's cap on Reference Images. It joins the batch rather than
    // being read inside the Section below, where it would not begin until React rendered
    // that far down — later than serial.
    orgSettingsOf(user.orgId),
    // What removing an Item takes along, for the question that is asked first.
    Promise.all([tenderRead, membersRead]).then(([read, people]) =>
      read === null ? null : pricesThatGo(read, people, user.id, store),
    ),
  ]);

  if (!tender) notFound();

  const t = await getTranslations("tenders");

  return (
    <PageOrg orgId={user.orgId}>
      <Screen
        top={{
          kind: "back",
          href: `/tenders/${tender.id}`,
          label: tender.reference,
          here: t("edit"),
          heading: true,
        }}
      >

        {/* The Owner this Tender already has, even if they have since been disabled and
            so are not in `members`: a picker that cannot show them reassigns them. */}
        <Measure>
          <EditTenderForm
            tenderId={tender.id}
            members={ownerOptions(members, {
              id: tender.ownerUserId,
              name: tender.ownerName,
            })}
            // Nobody else is offered the picker (ADR-0044). Only an Org Admin costs a read.
            mayHandOver={await mayHandOver(tender.ownerUserId, user)}
            defaults={tender}
          />
        </Measure>

        <Measure>
          <Section id="items" title={t("item.plural")}>
            <p className="type-quiet">{t("item.hint")}</p>

            {/* One fold per Item, summarised by the product name (ADR-0031). Both props
                are the same count read twice, and both are derived here rather than
                remembered: the reader is correcting one Item, so the rest stay shut. */}
            {tender.items.map((item) => (
              <EditTenderItemForm
                key={item.id}
                tenderId={tender.id}
                item={item}
                // The panel is also where this Item's Assignees are managed (ADR-0033):
                // the control lands where the reader already is when editing the Item.
                members={members}
                callerId={user.id}
                isOwner={tender.ownerUserId === user.id}
                prices={prices === null ? null : (prices.get(item.id) ?? [])}
                pictureCount={
                  referenceImages.filter((image) => image.tenderItemId === item.id).length
                }
                // The last Item cannot go: a Tender that asks for nothing is a Tender
                // nobody can Bid on, and the server refuses it either way.
                removable={tender.items.length > 1}
                // A fold over a list of one is a tap in front of the only thing there is
                // to edit.
                defaultOpen={tender.items.length === 1 || item.id === asked}
              />
            ))}

            <div id="add-items" className="scroll-mt-14 lg:scroll-mt-2">
              <AddTenderItemsForm
                tenderId={tender.id}
                offset={tender.items.length}
                takenCodes={tender.items.flatMap((item) => item.materialCode ?? [])}
              />
            </div>
          </Section>
        </Measure>

        {/* Buildspec screen 3 puts Reference Images on this screen, and they upload
            per-Tender: five pictures arrive in one email with nothing saying which Item
            each is of, so the placing happens below, against pictures you can see. */}
        <Section id="reference-images" title={t("referenceImages.title")}>
          {/* The hint lives on the input rather than on the heading — one sentence, beside
              the thing it is about. */}
          {/* What the plan leaves room for, worked out here because both halves of it are
              already in hand: the Items the Tender has, which is what buys the allowance,
              and the pictures already on it. A courtesy to the picker — the signing step
              refuses the same way and is what actually holds — but it is the half that
              arrives before somebody on mobile data spends the upload. */}
          <ReferenceImageUploader
            tenderId={tender.id}
            allowance={remainingUnderCap(
              referenceImageCap(settings.plan, tender.items.length),
              referenceImages.length,
            )}
          />

          <ReferenceImageGallery
            tenderId={tender.id}
            images={referenceImages}
            items={tender.items}
          />
        </Section>

      </Screen>
    </PageOrg>
  );
}
