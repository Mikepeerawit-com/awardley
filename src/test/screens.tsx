import { NextIntlClientProvider, useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import "@/app/globals.css";

import { BillingPortalForm } from "@/components/admin/billing-portal-form";
import { BillingSubscribeForm } from "@/components/admin/billing-subscribe-form";
import { BillingTrialForm } from "@/components/admin/billing-trial-form";
import { CurrencyConversionForm } from "@/components/admin/currency-conversion-form";
import { GroupRobotForm, GroupRobotStatus } from "@/components/admin/group-robot-form";
import { InviteForm } from "@/components/admin/invite-form";
import { PlanFacts } from "@/components/admin/plan-facts";
import { MembershipList } from "@/components/admin/membership-list";
import { AuthScreen } from "@/components/auth/auth-screen";
import { ChooseLanguageOptions } from "@/components/auth/choose-language-options";
import { LoginForm } from "@/components/auth/login-form";
import { SetPasswordForm } from "@/components/auth/set-password-form";
import { SignupForm } from "@/components/auth/signup-form";
import type { Account } from "@/components/frame/account-settings";
import { Frame } from "@/components/frame/frame";
import type { Place } from "@/components/frame/places";
import { TopLine, type Top } from "@/components/frame/top-line";
import { BeneathProvider } from "@/components/panel/beneath";
import { Panel, PanelBody, PanelRefusal } from "@/components/panel/panel";
import { AddQuote } from "@/components/quotes/add-quote";
import { CorrectQuote } from "@/components/quotes/correct-quote";
import { QuotePanelSkeleton } from "@/components/quotes/quote-panel-skeleton";
import { QuotedItem, type QuotedItemFacts } from "@/components/quotes/quoted-item";
import { RequestScreen } from "@/components/request/request-screen";
import { Screen as Page } from "@/components/screen";
import { SettingsHead, Ways } from "@/components/settings/settings-parts";
import {
  SettingsIndex,
  type SettingsPageName,
  SettingsScreen,
} from "@/components/settings/settings-screen";
import { EditTenderForm } from "@/components/tenders/edit-tender-form";
import { ListScreen } from "@/components/tenders/list-screen";
import { MyWorkList } from "@/components/tenders/my-work-list";
import { PriceSheetScreen } from "@/components/price-sheet/price-sheet-screen";
import { PapersForm } from "@/components/admin/papers-form";
import { OrderScreen } from "@/components/orders/order-screen";
import { QuotationScreen } from "@/components/quotation/quotation-screen";
import { BillForm } from "@/components/accounting/bill-form";
import { BillScreen } from "@/components/accounting/bill-screen";
import { BillPaymentScreen, BillsPaidScreen } from "@/components/accounting/bills-paid-screen";
import { BillsScreen } from "@/components/accounting/bills-screen";
import { ImportScreen, OldList } from "@/components/accounting/import-screen";
import { LateTaxInvoice } from "@/components/accounting/late-tax-invoice";
import { MoneyInScreen } from "@/components/accounting/money-in-screen";
import { MonthListScreen } from "@/components/accounting/month-list-screen";
import { MonthScreen } from "@/components/accounting/month-screen";
import { PayForm } from "@/components/accounting/pay-form";
import { PaymentScreen } from "@/components/accounting/payment-screen";
import { ReceiveForm } from "@/components/accounting/receive-form";
import { ReceivedScreen } from "@/components/accounting/received-screen";
import type { OldListOnPage } from "@/components/accounting/use-old-list";
import { DeliveryForm } from "@/components/tax-invoice/delivery-form";
import { InThai } from "@/components/tax-invoice/invoice-parts";
import { IssuedScreen } from "@/components/tax-invoice/issued-screen";
import { PoForm } from "@/components/tax-invoice/po-form";
import { StartScreen } from "@/components/tax-invoice/start-screen";
import { NewTenderForm } from "@/components/tenders/new-tender-form";
import { ReferenceImageGallery } from "@/components/tenders/reference-image-gallery";
import { ReferenceImageUploader } from "@/components/tenders/reference-image-uploader";
import { SupplierForm } from "@/components/suppliers/supplier-form";
import { SupplierList } from "@/components/suppliers/supplier-list";
import { SupplierScreen } from "@/components/suppliers/supplier-screen";
import { SearchInUse, SupplierTools } from "@/components/suppliers/supplier-tools";
import { AssigneeControls } from "@/components/tenders/assignee-controls";
import {
  AddTenderItemsForm,
  EditTenderItemForm,
} from "@/components/tenders/tender-item-forms";
import { Section } from "@/components/ui/section";
import { NothingHere } from "@/components/ui/nothing-here";
import { Measure } from "@/components/ui/screen-body";
import { ScreenError } from "@/components/ui/screen-error";
import { Bar, ScreenSkeleton } from "@/components/ui/screen-skeleton";
import { instantDayFormat } from "@/lib/calendar-date";
// A type only, and it has to stay one: the module is `server-only`, so a value
// imported from it would throw the moment a browser test loaded this file.
import type {
  ImportView,
  MoneyInView,
  PaymentFormView,
  PaymentView,
  ReceivedPayment,
  ReceivedView,
} from "@/lib/accounting/load";
import type {
  BillFormView,
  BillPayment,
  BillPaymentFormView,
  BillsPaidView,
  MoneyOutView,
  WaitingFile,
} from "@/lib/accounting/load-bills";
import type { MonthView } from "@/lib/accounting/load-month";
import type { OpenInvoice } from "@/lib/accounting/money-in";
import { blankBill, type OpenBill } from "@/lib/accounting/money-out";
import { checkedList, neededColumns, oldSheet } from "@/lib/accounting/old-list";
import type { SheetItem } from "@/lib/comparison/sheet";
import { rankQuotes } from "@/lib/comparison/ranking";
import type { DeliveryView, InvoiceStart, IssuedView, PoFormView } from "@/lib/invoices/load";
import type { OrderView } from "@/lib/orders/load";
import type { QuotationView } from "@/lib/quotation/load";
import type { QuotePhoto } from "@/lib/images/quote-photos";
import type { TenderFile } from "@/lib/files/files";
import type { ReferenceImage } from "@/lib/images/reference-images";
import type { Member, Membership, OwnerOption } from "@/lib/org/members";
import { shortNames } from "@/lib/org/short-names";
import {
  offeredInstead,
  priceSheetSummary,
  type Money,
  type PriceSheetSummary,
} from "@/lib/price-sheet/price-sheet";
import { blankQuote, quoteAsSubmitted } from "@/lib/quotes/quote-form";
import type { NoSupplierFound, Quote } from "@/lib/quotes/quotes";
import type { Askable, ListedSupplier, SupplierPage, WaitingAsk } from "@/lib/suppliers/load";
import type { MyWorkRow } from "@/lib/tenders/my-work";
import { requestGroups, requestState, type StepItem } from "@/lib/tenders/next-step";
import type { RequestView } from "@/lib/tenders/request-items";
import type { SourcingItem } from "@/lib/tenders/tender-screen";
import type { Tender, TenderItem } from "@/lib/tenders/tenders";
import { yourQuotes } from "@/lib/tenders/viewer";
import type { Worklist, WorklistRow } from "@/lib/tenders/worklist";
import { everything, landingFilter, type WorklistFilter } from "@/lib/tenders/worklist-filter";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";
import { drawnPapers } from "@/test/month-papers";
import { anan, anItem, mali, ownersView as madeUpRequest } from "@/test/requests";

/**
 * **Every screen, composed the way its page composes it** — the fixtures, and nothing
 * that measures or captures them.
 *
 * This began at the top of `screens.layout.test.tsx` and moved here when #78 gave it a
 * second reader. Two things now render these: the layout guard, which measures them and
 * asserts, and the contact sheet, which photographs them for somebody to look at. They
 * have to be the *same* screens or the sheet stops being evidence about the thing under
 * test — so there is one copy, and adding a screen here adds it to both.
 *
 * **This record is the seam every layout guard is built on, and since #131 that is a
 * promise rather than a happy accident.** A screen added below inherits all of them with
 * nothing else to remember: no sideways scroll at 390px in both locales, the region at the
 * desk, the top line and the body sharing a left edge, the one-row top line, and a contrast
 * walk over every word in both themes. What used to sit outside it — a hand-maintained table of
 * per-screen widths in `screens.layout.test.tsx`, kept honest by a reconciliation test —
 * has moved *into* each entry as `measure`, so there is one place to add a screen and one
 * place to state what it commits to.
 *
 * Each entry is a screen as the router really assembles it: the page's own `TopLine`, then
 * the page's body underneath, inside `ScreenBody`. **The frame round it is not in any of
 * them**, and that is the point: the side menu and the bar at the bottom belong to
 * `(app)/layout.tsx` rather than to a page, so {@link Screen} draws them once for all of
 * them, including the three that stand in for a page. A `loading.tsx` or an `error.tsx`
 * keeps the frame, and a fallback that took the way out with it would strand somebody on a
 * screen that could not load.
 *
 * The mocks these components need are **not** here. `vi.mock` is hoisted per file and
 * cannot be shared, so each renderer declares its own block — which is why the two look
 * duplicated and are not.
 */

/** Both locales, in the order everything downstream lists them. */
export const locales = [
  ["en", en],
  ["zh-Hans", zhHans],
] as const;

export type Locale = (typeof locales)[number][0];
export type Messages = typeof en;

/**
 * Each screen, as its page composes it under the `(app)` layout.
 *
 * **`measure` is the width that screen's prose and its form fields commit to**, in the
 * pixels a reader gets — the narrower column inside the region (ADR-0022). It is declared
 * here, beside the composition it is a claim about, because it is the one thing the region
 * rule leaves varying: the region is a single number stated once in the guard, and this is
 * not. Stated in pixels rather than as the `MeasureWidth` handed to `ScreenBody`, so that
 * the number asserted comes from somewhere other than the code under test — a declaration
 * that read the same token the component does could only ever agree with itself.
 *
 * `null` where a screen draws neither prose nor a form: a list is scanned, and spans the
 * region.
 *
 * **`flush` is a page made of rows**, which run to the edges of the panel and not in the
 * region: what is held there is the column their words stand on.
 *
 * **`at` is which of the three places the screen is in**, for whoever photographs it: the
 * frame marks it, and the frame is drawn by {@link Screen}.
 *
 * A function, not a const: the fixtures it reads are declared at the bottom of the file,
 * the way this repo's other layout suites arrange them, and a top-level object would
 * touch them before they exist.
 */
export function screens(m: Messages) {
  const recordingATender = (list: { initialText?: string; moreOpen?: boolean } = {}) => (
    <Body
      top={{
        kind: "back",
        href: "/tenders",
        label: m.tenders.title,
        here: m.tenders.record,
        heading: true,
      }}
    >
      <NewTenderForm
        orgId="org-example"
        company="Example Trading"
        members={ownerChoices}
        defaultOwnerId="user-somchai"
        today="2026-08-12"
        {...list}
      />
    </Body>
  );

  /**
   * The Owner's edit screen, drawn at rest or with either kind of fold on it down.
   *
   * A function rather than three literals because the records differ by a prop apiece,
   * and the reason there are three at all is that a `<details>` the reader has not opened
   * is invisible to `checkVisibility()` and therefore to every guard in the `layout`
   * project (ADR-0026).
   *
   * **An options object rather than positional booleans.** There are two axes since
   * ADR-0031 put each existing Item behind a fold of its own, and `editingATender(false,
   * true)` at a call site says nothing about which fold is which.
   */
  const editingATender = ({
    addingItem = false,
    addingList,
    openingItems = false,
  }: { addingItem?: boolean; addingList?: string; openingItems?: boolean } = {}) => (
    <Body
      top={{
        kind: "back",
        href: `/tenders/${tender.id}`,
        label: tender.reference,
        here: m.tenders.edit,
        heading: true,
      }}
    >
      <Measure>
        <EditTenderForm
          tenderId={tender.id}
          members={ownerChoices}
          mayHandOver
          defaults={tender}
        />
      </Measure>

      <Measure>
        <Section id="items" title={m.tenders.item.plural}>
          <p className="type-quiet">{m.tenders.item.hint}</p>

          {/* All three Items, and `removable` on every one — the Tender has more than
              one, so the destructive Remove is drawn per row. A fixture with a single
              Item would compose the one shape of this screen that has no Remove on it
              at all — and, since ADR-0031, the one shape that arrives with a fold open.
              `openingItems` opens all three rather than one: the forms are interchangeable
              only until somebody makes them not, and a record that opened one would pass
              in silence while two went unwalked. */}
          {tender.items.map((item) => (
            <EditTenderItemForm
              key={item.id}
              tenderId={tender.id}
              item={item}
              members={members}
              callerId={tender.ownerUserId}
              isOwner
              prices={unbrokenMembers.map(({ id, name }, at) => ({ userId: id, name, count: at + 1, hasPhotos: true }))}
              pictureCount={referenceImages.filter(({ tenderItemId }) => tenderItemId === item.id).length}
              removable
              defaultOpen={openingItems}
            />
          ))}

          <AddTenderItemsForm
            tenderId={tender.id}
            offset={tender.items.length}
            takenCodes={tender.items.flatMap((item) => item.materialCode ?? [])}
            defaultOpen={addingItem}
            initialText={addingList}
          />
        </Section>
      </Measure>

      {/* Outside the measure, as the page draws it: the gallery is a grid of tiles
          scanned rather than a line of prose read along. */}
      <Section id="reference-images" title={m.tenders.referenceImages.title}>
        {/* Uncapped, which is the widest the picker ever is: the record measures the
            shape a paid organisation gets, and an allowance changes no pixel of it. */}
        <ReferenceImageUploader tenderId={tender.id} allowance={null} />
        <ReferenceImageGallery
          tenderId={tender.id}
          images={referenceImages}
          items={tender.items}
        />
      </Section>
    </Body>
  );

  return {
    // The screen an Assignee actually opens (ADR-0021): their own Items, each with the button
    // that opens the form right there.
    "my work": { measure: null, flush: true, at: "myWork", body: myWork(m) },
    // The same screen with the work done, which is a screen in its own right rather than
    // the one above with rows removed: it draws one sentence and no list at all, and the
    // list reaching zero is the requirement this destination is built around.
    "my work, finished": { measure: 768, flush: true, at: "myWork", body: myWork(m, []) },
    // Every group, every ring and every next step at once, for the Owner of some and a finder
    // of others: the longest names in each, and a finished pile longer than the list draws.
    "the tender list": {
      measure: null,
      flush: true,
      at: "requests",
      body: listScreen({ filter: everything, rows: everyRow, finished: 63 }),
    },
    // The filter line in its **widest and busiest** state, because every state narrower than
    // this one is a subset of it: a search applied, so the line over the top one is drawn on a
    // phone, a count and Clear, and the notice of a missed submission the filter rejected.
    //
    // `revealMissed` is on because that is the notice's **longer** sentence in `zh-Hans`, and
    // its Hide link is geometrically identical to the Show link it replaces.
    "the tender list, filtered": {
      measure: null,
      flush: true,
      at: "requests",
      body: listScreen({
        filter: {
          mine: true,
          text: "gloves",
          progress: ["sourcing", "quoted"],
          notYetSourced: true,
          revealMissed: true,
        },
        rows: [deadRow, unbrokenRow],
        onList: 47,
        suppressedMissed: 1,
      }),
    },
    // The filters themselves, which on a phone hold the four views and the search as well.
    "the tender list, its filters open": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all="header details > summary">
          {listScreen({ filter: landingFilter, rows: everyRow })}
        </Pressed>
      ),
    },
    // The three emptinesses, which are opposite news and never one sentence.
    "the tender list, nothing found": {
      measure: null,
      flush: true,
      at: "requests",
      body: listScreen({
        filter: { ...landingFilter, text: "NitrileExaminationGlovesPowderFreeSizeMediumNonSterile" },
        rows: [],
        onList: 47,
      }),
    },
    // Nothing left to do under it, which is when a reader asks what it counts.
    "the tender list, needs prices and finds none": {
      measure: null,
      flush: true,
      at: "requests",
      body: listScreen({ filter: { ...everything, notYetSourced: true }, rows: [], onList: 47 }),
    },
    "the tender list, nothing of yours": {
      measure: null,
      flush: true,
      at: "requests",
      body: listScreen({ filter: landingFilter, rows: [], onList: 47 }),
    },
    "the tender list, nothing recorded yet": {
      measure: null,
      flush: true,
      at: "requests",
      body: listScreen({ filter: landingFilter, rows: [] }),
    },
    // ── The Owner's two forms, which until #143 no record held ──────────────────────
    //
    // Both are real routes carrying real forms, and neither was in this file — so neither
    // was in a single guard this record confers. It is the fault #135 found on the working
    // sheet, one ticket later and on two more screens, and ADR-0019 already carries the
    // lesson: a contrast claim, a focus ring, a tap floor and a region width are each a
    // claim about a *list of surfaces*, and the list is only as long as the screens
    // somebody measured.
    "recording a tender": { measure: null, at: "new", body: recordingATender() },
    // One paste away, and most of the screen: what was understood, the client, the date
    // and the button.
    "recording a tender, with a list read": {
      measure: null,
      at: "new",
      body: recordingATender({ initialText: cleanList, moreOpen: true }),
    },
    // Lines that need somebody, open on their inputs, and the button waiting for them.
    "recording a tender, with lines to fix": {
      measure: null,
      at: "new",
      body: recordingATender({ initialText: markedList }),
    },
    "recording a tender, list not read": {
      measure: null,
      at: "new",
      body: recordingATender({ initialText: "Product\tQty\tUnit" }),
    },
    "recording a tender, with rows and columns left out": {
      measure: null,
      at: "new",
      body: recordingATender({
        initialText: "No.\tItem\tQty\tUnit\tTarget price\n1\tApron\t99999999999.999\tbox\t12\nAlso 20 boxes of wipes\nTotal\t\t50",
      }),
    },
    "recording a tender, correcting one item": {
      measure: null,
      at: "new",
      body: <Pressed first="[data-line-toggle]">{recordingATender({ initialText: cleanList })}</Pressed>,
    },
    // ── One client request, as `RequestScreen` draws it for whoever reads it ──────────
    //
    // At rest one Item stands open and the Details band is shut, which is what a reader
    // arriving meets. What is behind a press is measured by the records under it: a shut
    // `<details>` fails `checkVisibility()` and a row that is folded away draws nothing, so
    // every guard in the `layout` project is blind to both until somebody opens them.
    "a tender": { measure: null, flush: true, at: "requests", body: requestScreen(ownersView) },
    // Every kind of Item and price there is, at once: ranked, chosen, ruled out one and all,
    // priced by another unit, given up on, with photos and notes, and the money under each.
    "a tender, everything open": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Pressed all={foldedAway}>{requestScreen(ownersView)}</Pressed>,
    },
    // Colleagues have priced every Item, and the Owner, who finds prices too, has not.
    "a tender, the owner's own prices still owed": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed first="section[aria-labelledby=next-step] summary">
          {requestScreen(ownPricesOwedView)}
        </Pressed>
      ),
    },
    "a tender, picking its people": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen(ownersView, { people: "item-gloves" }),
    },
    "a tender, picking people for every item": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen(unaskedView, { people: "all" }),
    },
    "a tender, everybody picked for every item": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen(allAskedView, { people: "all" }),
    },
    "a tender, a price's menu open": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Pressed first=".price-row .c-more button">{requestScreen(ownersView)}</Pressed>,
    },
    "a tender, the chosen price's menu open": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all={foldedAway} first=".price-row .c-more button">
          {requestScreen(readyView)}
        </Pressed>
      ),
    },
    "a tender, its own menu open": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Pressed first="header button[aria-haspopup]">{requestScreen(sentView)}</Pressed>,
    },
    // Every price chosen and sold: the one state with two buttons in the head.
    "a tender, ready to send": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen(readyView),
    },
    // The same with the price sheet's own read missing: nothing on it says it can go out.
    "a tender, not everything read": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen({ ...readyView, priceSheet: "unreadable" }),
    },
    "a tender, price sheet open": {
      measure: null,
      flush: true,
      at: "requests",
      body: <PriceSheetScreen view={readyView} today={fixtureToday} />,
    },
    "price sheet, large and provisional": {
      measure: null,
      flush: true,
      at: "requests",
      body: <PriceSheetScreen view={sheetExample(false)} today={fixtureToday} />,
    },
    "price sheet, nothing offered": {
      measure: null,
      flush: true,
      at: "requests",
      body: <PriceSheetScreen view={sheetExample(true)} today={fixtureToday} />,
    },
    "price sheet, unreadable": {
      measure: null,
      flush: true,
      at: "requests",
      body: <PriceSheetScreen view={{ ...readyView, priceSheet: "unreadable" }} today={fixtureToday} />,
    },
    "a quotation, not yet sent": {
      measure: null,
      flush: true,
      at: "requests",
      body: <QuotationScreen view={quotationView} today={fixtureToday} />,
    },
    // One that replaced another, with the longest words there are and no VAT of ours.
    "a quotation, sent": {
      measure: null,
      flush: true,
      at: "requests",
      body: <QuotationScreen view={sentQuotationView} today={fixtureToday} />,
    },
    "a purchase order, not yet sent": {
      measure: null,
      flush: true,
      at: "requests",
      body: <OrderScreen view={orderView} today={fixtureToday} />,
    },
    "a purchase order, sent": {
      measure: null,
      flush: true,
      at: "requests",
      body: <OrderScreen view={sentOrderView} today={fixtureToday} />,
    },
    suppliers: {
      measure: null,
      flush: true,
      at: "suppliers",
      body: supplierList(m, { suppliers: listedSuppliers, waiting: waitingAsks }),
    },
    // One found by a search, with nothing in any name that a line could break at.
    "suppliers, searched, with unbroken names": {
      measure: null,
      flush: true,
      at: "suppliers",
      body: supplierList(m, {
        suppliers: [unbrokenListed],
        waiting: [{ ...waitingAsks[0], supplier: unbrokenListed.name, item: unbrokenProduct }],
        search: unbrokenProduct,
      }),
    },
    "no suppliers yet": {
      measure: null,
      flush: true,
      at: "suppliers",
      body: supplierList(m, { suppliers: [], waiting: [] }),
    },
    "a supplier": {
      measure: null,
      flush: true,
      at: "suppliers",
      body: <SupplierScreen view={supplierView} waiting={[waitingAsks[0]]} today={suppliersToday} />,
    },
    // Read by somebody who found one of the prices, with every way there is to reach anybody.
    "a supplier, with unbroken names, for a colleague": {
      measure: null,
      flush: true,
      at: "suppliers",
      body: (
        <SupplierScreen view={unbrokenSupplierView} waiting={[]} today={suppliersToday} />
      ),
    },
    "adding a supplier": {
      measure: null,
      flush: true,
      at: "suppliers",
      body: (
        <Over page={supplierList(m, { suppliers: listedSuppliers, waiting: waitingAsks })} at="/suppliers">
          <SupplierForm supplier={null} today={suppliersToday} />
        </Over>
      ),
    },
    // Opened from an order by an Org Admin, with a number that nobody has sorted yet.
    "correcting a supplier": {
      measure: null,
      flush: true,
      at: "suppliers",
      body: (
        <Over page={supplierList(m, { suppliers: listedSuppliers, waiting: [] })} at="/suppliers">
          <SupplierForm
            supplier={unbrokenSupplierView.supplier}
            lastChange={{ name: unbrokenMembers[0].name, on: "2027-01-11" }}
            today={suppliersToday}
            openMore
          />
        </Over>
      ),
    },
    // Whom to ask for the second of three items, the first two with somebody asked already.
    "adding a price, with whom to ask": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Over page={lampLine()}>{whomToAsk()}</Over>,
    },
    "adding a price, with whom to ask, with unbroken names": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={lampLine(unbrokenListed.name)}>
          {whomToAsk([
            { ...unbrokenListed, askedOn: null, isPriced: false },
            { ...unbrokenListed, id: "unbroken-2", price: null, askedOn: "2027-01-11", isPriced: false },
          ])}
        </Over>
      ),
    },
    "a tender, with suppliers asked": {
      measure: null,
      flush: true,
      at: "requests",
      body: lampLine(),
    },
    "tax invoices": inThai(<StartScreen start={invoiceStart} />),
    "who has not paid": inThai(<MoneyInScreen view={moneyInView} />),
    "supplier bills": inThai(<BillsScreen view={moneyOutView} />),
    "supplier bills, none": inThai(<BillsScreen view={{ ...moneyOutView, files: [], bills: [] }} />),
    "a supplier's bill, read": inThai(<BillForm view={readBillView} />),
    "a supplier's bill, read and wrong": inThai(<BillForm view={wrongBillView} />),
    "a supplier's bill, read and with a supplier to confirm": inThai(<BillForm view={offeredBillView} />),
    "a supplier's bill, locked": inThai(<BillForm view={lockedBillView} />),
    "a supplier's bill, typed": inThai(<BillForm view={typedBillView} />),
    "a supplier's bill, saved": inThai(<BillScreen view={savedBillView} bill={savedBillView.bill!} />),
    "a supplier's bill, paid in part": inThai(
      <BillScreen view={partPaidBillView} bill={partPaidBillView.bill!} />,
    ),
    "a supplier's bill, cancelled": inThai(
      <BillScreen view={cancelledBillView} bill={cancelledBillView.bill!} />,
    ),
    "a tax invoice that came later": inThai(
      <LateTaxInvoice view={lateView} bill={lateView.bill!} month="2027-01" sent={{ "2027-01-01": "2027-02-03" }} />,
    ),
    "a supplier paid": inThai(<PayForm view={payView} />),
    "a supplier paid, twice perhaps": inThai(<PayForm view={payCopyView} />),
    "suppliers' bills, paid": inThai(<BillsPaidScreen view={billsPaidView} />),
    "a supplier's payment": inThai(<BillPaymentScreen payment={aBillPayment} isOld={false} />),
    "a supplier's payment, undone": inThai(
      <BillPaymentScreen payment={undoneBillPayment} isOld={false} />,
    ),
    "a month": inThai(<MonthScreen view={monthView} />),
    "a month, nothing left to do": inThai(<MonthScreen view={wholeMonthView} />),
    "a month, no papers": inThai(<MonthScreen view={emptyMonthView} />),
    "a month, sent and changed since": inThai(<MonthScreen view={sentMonthView} />),
    "a month's sales": inThai(<MonthListScreen view={fullMonthView} list="sales" />),
    "a month's purchases": inThai(<MonthListScreen view={fullMonthView} list="purchases" />),
    "a month's tax held back": inThai(<MonthListScreen view={fullMonthView} list="held" />),
    "money received": inThai(<ReceiveForm view={receiveView} />),
    // With an old invoice, for which no receipt can be made here.
    "money received for an old invoice": inThai(<ReceiveForm view={receiveOldView} />),
    "payments received": inThai(<ReceivedScreen view={receivedView} />),
    "a payment": inThai(<PaymentScreen view={paymentView} isOld={false} />),
    "a payment, undone": inThai(<PaymentScreen view={undonePaymentView} isOld={false} />),
    "an old sales list, not picked": inThai(<ImportScreen view={importView} />),
    "an old sales list, checked": inThai(<OldList view={importView} on={oldListOnPage()} />),
    // A heading that says nothing, so that somebody has to say which column it is.
    "an old sales list, a column missing": inThai(
      <OldList view={importView} on={oldListOnPage("?")} />,
    ),
    "a client's PO, typed": inThai(<PoForm view={typedPoView} />),
    "a client's PO, read": inThai(<PoForm view={readPoView} />),
    // It does not come to the total that was typed, and its last unit and price are wider than any
    // real one.
    "a client's PO, read and wrong": inThai(<PoForm view={wrongPoView} />),
    "a tax invoice, not issued": inThai(<DeliveryForm view={deliveryView} isOld />),
    "a tax invoice, issued": inThai(<IssuedScreen invoice={issuedView} />),
    // Sent, and answered for by the client in part: the Outcome comes first in an opened Item.
    "a tender, with the client": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Pressed all={foldedAway}>{requestScreen(sentView)}</Pressed>,
    },
    // The same route, drawn for somebody who does not own the Tender (ADR-0020, #92): their
    // own Quotes, no choice, no money and nobody else's work.
    "a tender somebody else owns": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen(colleaguesView, { readerId: "user-nok" }),
    },
    "a tender somebody else owns, everything open": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all={foldedAway}>
          {requestScreen(colleaguesView, { readerId: "user-nok" })}
        </Pressed>
      ),
    },
    // The same page where nothing has a place to break: what tells two Items apart is often
    // the end of the name, so none of it may be cut short or widen the page.
    "a tender, the client's answers with unbroken names": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Pressed all={foldedAway}>{requestScreen(unbrokenSentView)}</Pressed>,
    },
    // What is said before a win or a loss is told to people, with nowhere to break in any name.
    "a tender, asked before an item is lost": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all={foldedAway} pick={["select[name=outcome]", "lost"]}>
          {requestScreen(unbrokenSentView)}
        </Pressed>
      ),
    },
    "a tender, asked before a client picture goes": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all="details > summary" first="[data-remove]">
          {requestScreen(ownersView)}
        </Pressed>
      ),
    },
    "a tender, prices found by an unbroken name, in an unbroken unit": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Pressed all={foldedAway}>{requestScreen(unbrokenView)}</Pressed>,
    },
    "a tender, picking among people with unbroken names": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen(unbrokenView, { people: "item-gloves" }),
    },
    "a tender, picking among fifteen people for every item": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen({ ...unaskedView, members: fifteen }, { people: "all" }),
    },
    "a tender, picking people with unbroken names for every item": {
      measure: null,
      flush: true,
      at: "requests",
      body: requestScreen({ ...unaskedView, members: unbrokenView.members }, { people: "all" }),
    },
    "a tender somebody else owns, in an unbroken unit": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all={foldedAway}>
          {requestScreen(unbrokenColleaguesView, { readerId: unbrokenMembers[0].id })}
        </Pressed>
      ),
    },
    "the people finding prices of an item, with unbroken names": {
      measure: null,
      at: "requests",
      body: (
        <Body top={itemTop}>
          <AssigneeControls
            tenderId={tender.id}
            itemId={gloves.id}
            itemName={gloves.productName}
            assignees={unbrokenMembers.slice(0, 2)}
            members={unbrokenMembers}
            callerId={unbrokenMembers[0].id}
            isOwner
          />
        </Body>
      ),
    },
    // Tender files in its other everyday shapes: none, several, and one about to be removed.
    "tender files, no files": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Pressed all="details > summary">{requestScreen({ ...ownersView, files: [] })}</Pressed>,
    },
    "tender files, several files": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all="details > summary">
          {requestScreen({ ...ownersView, files: contactSheetFiles })}
        </Pressed>
      ),
    },
    "tender files, confirm remove open": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Pressed all="details > summary" first="[data-testid=file-drop-area] li button">
          {requestScreen({ ...ownersView, files: contactSheetFiles })}
        </Pressed>
      ),
    },
    // The Owner's other form, and the densest screen in the app after the working sheet:
    // the Tender's own fields, one form per Item, an uploader, a gallery of the client's
    // pictures with a picker on every one, and the Assignee controls under all of it.
    //
    // **Three records off one body, unlike the Tender detail's pair.** That screen's
    // folds-open twin is written out in full because it is a different screen — the
    // Owner's rather than the Assignee's, with the working sheet in place of the sourcing
    // rows. These three differ in one prop each, so a second and third copy of sixty
    // lines would be a hundred and twenty lines that could drift apart while all three
    // kept passing.
    //
    // **The screen as it is arrived at**: every Item shut behind its product name
    // (ADR-0031) and the add-an-item fold shut under them, which is what a reader who
    // came to correct one thing scrolls past.
    "editing a tender": { measure: 768, at: "requests", body: editingATender() },
    // **The same screen with the add-an-item fold open**, and it exists for the reason
    // ADR-0026 gives: a shut `<details>` fails `checkVisibility()`, so with the fold down
    // the contrast walk, the tap floor and the 390px measure all stop at its summary bar
    // and four inputs and a submit go unwalked.
    // What goes with an Item is said before it goes, and so is that a picture does.
    "editing a tender, asked before an item goes": {
      measure: 768,
      at: "requests",
      body: <Pressed first="[id^=edit-item] [data-remove]">{editingATender({ openingItems: true })}</Pressed>,
    },
    "editing a tender, asked before a picture goes": {
      measure: 768,
      at: "requests",
      body: <Pressed first="li [data-remove]">{editingATender()}</Pressed>,
    },
    "editing a tender, adding an item": {
      measure: 768,
      at: "requests",
      body: editingATender({ addingItem: true }),
    },
    // **And with all three existing Items open**, for the same reason again and about the
    // forms ADR-0031 folded: three Save buttons, three Removes and twelve inputs that
    // every guard walked before the fold went in front of them, and would silently stop
    // walking now. All three, because a record that opened one would leave two unwalked.
    "editing a tender, adding a list": {
      measure: 768,
      at: "requests",
      body: editingATender({ addingItem: true, addingList: cleanList }),
    },
    "editing a tender, with every item open": {
      measure: 768,
      at: "requests",
      body: editingATender({ openingItems: true }),
    },
    "adding items from the request": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(ownersView)}>
          <AddTenderItemsForm
            tenderId={tender.id}
            takenCodes={[]}
            panel={{ reference: tender.reference, client: tender.clientName, number: tender.items.length }}
            initialText={markedList}
          />
        </Over>
      ),
    },
    "editing one item from the request": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(ownersView)}>
          <EditTenderItemForm
            tenderId={tender.id}
            item={tender.items[0]}
            members={[]}
            callerId={tender.ownerUserId}
            isOwner
            removable
            panel={{ reference: tender.reference, client: tender.clientName, number: 1 }}
          />
        </Over>
      ),
    },
    // ── Adding and correcting a price: a panel over the page it was opened from ──────
    //
    // Each is drawn over that page, because the two are on the screen together at a desk, and
    // the page has to stay as wide as it was with the panel over it.
    "adding a price": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Over page={requestScreen(colleaguesView)}>{addingAPrice()}</Over>,
    },
    // More opened and the product a different one, which is every field there is. Pressed and
    // not opened by a prop, and for the reason ADR-0026 gives: a shut `<details>` is walked by
    // no guard.
    "adding a price, with everything open": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(colleaguesView)}>
          <Pressed all="details > summary" first="input[name=matchType]">
            {addingAPrice()}
          </Pressed>
        </Over>
      ),
    },
    "adding a price in another currency": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(colleaguesView)}>
          <Pressed first="input[value=other]">{addingAPrice()}</Pressed>
        </Over>
      ),
    },
    // Over My work the panel also says whose request it is, and by when. Two answers already
    // stand on this Item, the reader's own among them, each with the note they left.
    "adding a price from My work, after finding no supplier": {
      measure: null,
      flush: true,
      at: "myWork",
      body: (
        <Over page={myWork(m)} at="/my-work">
          {addingAPrice({ noSupplier: givenUpTwice })}
        </Over>
      ),
    },
    // Reached by a link, by somebody who is not finding prices for the Item (ADR-0033).
    "adding a price to an item you are not on": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(colleaguesView)}>
          {addingAPrice({ readerId: "user-ploy" })}
        </Over>
      ),
    },
    "no supplier found": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(colleaguesView)}>
          <Pressed first="footer button[type=button]">{addingAPrice()}</Pressed>
        </Over>
      ),
    },
    // The Owner's, correcting somebody else's: it says whose it is. A foreign price, so the
    // currency that is told and not asked is a real one, and More is open for its photos.
    "correcting a price": {
      measure: null,
      flush: true,
      at: "requests",
      body: <Over page={requestScreen(ownersView)}>{correctingAPrice()}</Over>,
    },
    // The same with everything there is to say of its conversion: the last rate known, in words.
    "correcting a price at the last known rate": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(ownersView)}>{correctingAPrice({ isStale: true })}</Over>
      ),
    },
    // The one delete that asks first: this price is the one that was chosen.
    "deleting the price that was chosen": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(ownersView)}>
          <Pressed first="footer button[type=button]">{correctingAPrice()}</Pressed>
        </Over>
      ),
    },
    // Both with nothing in any name that a line could break at: the product and the unit, who
    // found the price and from whom, and who gave up. Over My work, which names it all again.
    "adding a price, with unbroken names": {
      measure: null,
      flush: true,
      at: "myWork",
      body: (
        <Over page={myWork(m, unbrokenWorkRows)} at="/my-work">
          <Pressed all="details > summary" first="input[name=matchType]">
            {addingAPrice({
              item: unbrokenQuotedItem,
              noSupplier: unbrokenMembers.slice(1).map((person) => ({
                ...givenUpTwice[0],
                userId: person.id,
                name: person.name,
                note: unbrokenProduct,
              })),
            })}
          </Pressed>
        </Over>
      ),
    },
    "correcting a price, with unbroken names": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(unbrokenView)}>
          <Pressed first="footer button[type=button]">
            {correctingAPrice({
              item: unbrokenQuotedItem,
              quote: {
                ...gloveQuotes[0],
                supplierName: unbrokenProduct,
                quotedUnit: unbrokenProduct,
                sourcedByName: unbrokenMembers[1].name,
              },
            })}
          </Pressed>
        </Over>
      ),
    },
    "a price that was not saved": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(colleaguesView)}>
          <Panel title={m.quotes.addTitle}>
            <PanelBody>
              <QuotedItem item={quotedItem()} />
              <PanelRefusal>{m.quotes.notSaved.offline}</PanelRefusal>
            </PanelBody>
          </Panel>
        </Over>
      ),
    },
    "a price on its way": {
      measure: null,
      flush: true,
      at: "requests",
      body: (
        <Over page={requestScreen(ownersView)}>
          <QuotePanelSkeleton title={m.quotes.addTitle} />
        </Over>
      ),
    },
    // ── Settings: one person's own, and an Org Admin's four pages ───────────────────
    //
    // **Settings itself is here twice**, an Org Admin's and a member's: the company's pages
    // are listed on the first and not on the second, and it is the only composition in the
    // app that differs by who is looking. The four pages are `async` Server Components
    // behind an `isOrgAdmin` gate, so each is composed here from the parts its page draws.
    "Settings": {
      measure: null,
      at: "settings",
      body: <SettingsIndex account={administrator} moneyLayer />,
    },
    "Settings, for a member who is not an Org Admin": {
      measure: null,
      at: "settings",
      body: <SettingsIndex account={member} moneyLayer />,
    },
    "Settings, for somebody whose names have nowhere to break": {
      measure: null,
      at: "settings",
      body: <SettingsIndex account={unbroken} moneyLayer />,
    },
    "the People screen": {
      measure: null,
      at: "settings",
      body: (
        <SettingsBody at="people">
          <h1 className="sr-only">{m.people.title}</h1>
          <MembershipList members={memberships} readerId="user-somchai" />
          <InviteForm />
        </SettingsBody>
      ),
    },
    "People with one long name and address": {
      measure: null,
      at: "settings",
      body: (
        <SettingsBody at="people">
          <h1 className="sr-only">{m.people.title}</h1>
          <MembershipList
            readerId="user-somchai"
            members={[{ ...memberships[0], name: "A".repeat(90), email: "a".repeat(64) + "@example.test" }]}
          />
          <InviteForm />
        </SettingsBody>
      ),
    },
    "the WeCom group before an address is saved": {
      measure: 672,
      at: "settings",
      body: (
        <SettingsBody at="group-robot">
          <SettingsHead title={m.groupRobot.title} company={company}>
            <GroupRobotStatus configured={false} updatedAt={null} timezone="Asia/Bangkok" />
          </SettingsHead>
          <GroupRobotForm configured={false} />
        </SettingsBody>
      ),
    },
    "the WeCom group screen": {
      measure: 672,
      at: "settings",
      body: (
        <SettingsBody at="group-robot">
          <SettingsHead title={m.groupRobot.title} company={company}>
            {/* Set up, which is the fuller of the two shapes: it draws the sentence saying
                when it was last changed and the control that removes it, neither of which
                exists on an org that has never saved one. */}
            <GroupRobotStatus
              configured
              updatedAt="2026-08-20T09:15:00Z"
              timezone="Asia/Bangkok"
            />
          </SettingsHead>
          <GroupRobotForm configured />
        </SettingsBody>
      ),
    },
    "the converting-foreign-prices screen": {
      measure: 672,
      at: "settings",
      body: (
        <SettingsBody at="currency-conversion">
          <SettingsHead title={m.currencyConversion.title} company={company}>
            <ConvertedInto currency={tender.reportingCurrency} />
          </SettingsHead>
          <CurrencyConversionForm percent={2.5} />
        </SettingsBody>
      ),
    },
    "the papers screen": {
      measure: 672,
      at: "settings",
      body: (
        <SettingsBody at="papers">
          <PapersForm
            company={company}
            details={{ ...quotationView.says.company, bankTh: "", bankEn: "" }}
            pictures={{ logo: null, stamp: null, signature: null }}
          />
        </SettingsBody>
      ),
    },
    // Plan and payment, twice: it is the one screen in Settings whose *body* differs by the
    // organisation looking at it, and neither half contains the other. An organisation that
    // has never paid is offered two things and told one; one whose card has just stopped
    // working is offered one thing and told four, including the two longest sentences here.
    "the plan and payment screen": {
      measure: 672,
      at: "settings",
      body: (
        <SettingsBody at="billing" moneyLayer={false}>
          <SettingsHead title={m.billing.plan.free} company={company}>
            <BillingFacts
              plan={{ id: "free", openTenderCap: 1, membershipCap: 3, photosPerItemCap: 5, moneyLayer: false }}
              live={4}
              paid={null}
            />
          </SettingsHead>
          <Ways>
            <BillingTrialForm />
            {/* Four, which is the org the People screen above is drawn for: two fixtures
                naming two different-sized organisations would photograph as two products. */}
            <BillingSubscribeForm live={4} main={false} />
          </Ways>
        </SettingsBody>
      ),
    },
    "the plan and payment screen, for an organisation whose last payment failed": {
      measure: 672,
      at: "settings",
      body: (
        <SettingsBody at="billing">
          <SettingsHead title={m.billing.plan.paid} company={company}>
            {/* Paying for fewer people than are in the org, which is the gap the two
                numbers exist to show and the widest this sentence gets. */}
            <BillingFacts
              plan={{ id: "paid", openTenderCap: null, membershipCap: null, photosPerItemCap: null, moneyLayer: true }}
              paid={3}
              live={4}
            />
            {/* The trial this organisation converted from, still said: the date is kept
                after it lapses precisely so this line can exist. */}
            <BillingTrialEnded endedAt="2026-08-20T09:15:00Z" />
            <p className="text-destructive">{m.billing.pastDue}</p>
          </SettingsHead>
          <Ways>
            <BillingPortalForm main />
          </Ways>
        </SettingsBody>
      ),
    },
    // The three screens that stand in for the others, and are screens in their own right:
    // whoever taps a link on a phone sees the first of these before anything else, the
    // second instead of a blank page when the fetch behind it fails (#57), and the third
    // when the address leads nowhere.
    "the loading fallback": {
      measure: null,
      at: "requests",
      body: (
        <>
          <TopLine
            top={{
              kind: "title",
              title: <Bar className="h-4 w-32" />,
              heading: false,
              mark: true,
            }}
          />
          <ScreenSkeleton />
        </>
      ),
    },
    // A digest of the length Next really mints, since it is the one string on this screen
    // that nobody chose the width of.
    "a screen that threw": {
      measure: 768,
      at: "requests",
      body: (
        <>
          <TopLine top={{ kind: "title", title: m.app.error.title, mark: true }} />
          <ScreenError digest="3990102495" retry={() => {}} />
        </>
      ),
    },
    "a page that is not there": {
      measure: 768,
      at: "requests",
      body: (
        <Body top={{ kind: "title", title: m.app.notFound.title, mark: true }}>
          <NothingHere />
        </Body>
      ),
    },
    "a page from an earlier version": {
      measure: 768,
      at: "requests",
      body: (
        <Body top={{ kind: "title", title: m.app.outOfDate.title, mark: true }}>
          <NothingHere explain={m.app.outOfDate.explain} />
        </Body>
      ),
    },
  } as const satisfies Record<string, Drawn>;
}

/** One entry of {@link screens}. */
export type Drawn = {
  measure: number | null;
  flush?: true;
  at: Place;
  body: React.ReactNode;
};

/**
 * **The screens reached before signing in**, which the record above cannot hold.
 *
 * They have no `(app)` frame — no side menu, no bottom bar, and a `main` of their own at
 * `max-w-sm` rather than the region — so they are composed through {@link SignedOut}
 * instead of {@link Screen}, and the width and region guards leave them to
 * `auth-screen.layout.test.tsx`. What they share with everything else is the palette, the
 * type and the controls, which is exactly what the colour, keyboard and motion suites ask
 * about — so those three walk this record and the one above, and neither has a screen the
 * other cannot see.
 *
 * **All four, since #135.** Only the sign-in screen was ever measured, hand-composed twice
 * over in two suites, and the reason given was that `LoginForm` is the busiest of the
 * three forms. That is true of a *width* — the busiest column is the one that pushes — and
 * it is not true of a colour: `/signup` draws a currency picker and hinted fields that no
 * other screen has, and `/choose-language` draws no field at all and two full-width
 * buttons instead. A palette that failed on either would have failed unwatched.
 *
 * Each is a fragment rather than a whole page, for the reason the record above gives:
 * whoever is drawing it decides the theme and the locale.
 *
 * **`body` on each entry, the way {@link screens} carries one**, though there is nothing
 * beside it here and no `measure` for a signed-out screen to commit to. The three suites
 * that walk both records walk them in the same line of code, and a record that answered a
 * bare node would make each of them write the difference out — which is five places to get
 * it wrong, to save one word.
 */
export function signedOutScreens(m: Messages) {
  return {
    "the sign-in screen": {
      body: (
        <AuthScreen title={m.login.title} description={m.login.description}>
          <LoginForm />
        </AuthScreen>
      ),
    },
    // Where somebody invited into the org lands from their email link, and the only
    // screen in the app with two password fields on it.
    "the set-a-password screen": {
      body: (
        <AuthScreen title={m.setPassword.title} description={m.setPassword.description}>
          <SetPasswordForm />
        </AuthScreen>
      ),
    },
    // The screen an organisation is created through (ADR-0039). The longest signed-out
    // form there is, the only one with a select on it, and the only one carrying hints
    // under fields.
    "the sign-up screen": {
      body: (
        <AuthScreen title={m.signup.title} description={m.signup.description}>
          <SignupForm />
        </AuthScreen>
      ),
    },
    // Asked before anything else, and drawn in both languages at once because whoever is
    // reading it cannot yet be assumed to read either (ADR-0011). No field on it at all,
    // which makes it the one signed-out screen that is nothing but controls.
    "the choose-a-language screen": {
      body: (
        <AuthScreen title={m.chooseLanguage.title}>
          <ChooseLanguageOptions />
        </AuthScreen>
      ),
    },
  };
}

/**
 * A signed-out screen, in the box the real `body` gives it.
 *
 * {@link Screen}'s two lines minus the shell: the same {@link Ground}, so the theme is
 * carried the same way, and the same full-height flex column, because `AuthScreen` takes
 * `flex-1` inside it and centres itself in what that gives — which it can only do if
 * something above it has a height.
 */
export function SignedOut({
  locale,
  messages,
  theme = "light",
  children,
}: {
  locale: Locale;
  messages: Messages;
  theme?: Theme;
  children: React.ReactNode;
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
      <Ground locale={locale} theme={theme}>
        <div className="flex min-h-dvh flex-col">{children}</div>
      </Ground>
    </NextIntlClientProvider>
  );
}

/**
 * A screen wrapped in the provider every one of them needs, inside the box the real
 * `body` gives it.
 *
 * Both renderers need exactly this and nothing more, so the wrapping lives here rather
 * than being retyped either side.
 *
 * **The full-height flex column is `body`.** `app/layout.tsx` gives `body` one and the
 * frame takes `flex-1` inside it; `min-h-dvh` is that height stated against the viewport,
 * since this div has no `html` above it to inherit one from. Without it the bar at the
 * bottom lands directly under the last row of a short screen instead of at the foot of the
 * phone, where a thumb finds it. The {@link Frame} is the one `(app)/layout.tsx` draws,
 * told where the reader is instead of asking the address bar.
 *
 * It is drawn for {@link administrator}, whose Settings is the fullest and who belongs to
 * more than one company: the worst case for every width in it.
 *
 * **`theme` is a parameter of this wrapper and not of any one suite**, so that a screen
 * added to the record above is measured in both themes by whatever already measures it,
 * and neither theme is a parallel seam somebody has to remember. It defaults to light,
 * which is what every suite predating a theme was measuring anyway.
 */
export function Screen({
  locale,
  messages,
  theme = "light",
  at = "requests",
  children,
}: {
  locale: Locale;
  messages: Messages;
  theme?: Theme;
  at?: Place;
  children: React.ReactNode;
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
      <Ground locale={locale} theme={theme}>
        <div className="flex min-h-dvh flex-col">
          <Frame at={{ place: at, exactly: true }} account={administrator}>
            {children}
          </Frame>
        </div>
      </Ground>
    </NextIntlClientProvider>
  );
}

/** The two themes the token file answers. */
export const themes = ["light", "dark"] as const;

export type Theme = (typeof themes)[number];

/**
 * The ground a screen is drawn on, carrying the theme the way the real root carries it.
 *
 * The class is what `.dark` in `globals.css` selects on, and the two utilities are what
 * `@layer base` gives the real `body` — stated again here because a wrapper that only set
 * the class would redefine every token and then paint them onto nothing, leaving a dark
 * screen on a white page.
 *
 * Exported for the signed-out screens, which have no `(app)` shell around them and so
 * cannot reach it through {@link Screen}: it is the same ground either way, which is the
 * point of it being one component.
 */
export function Ground({
  locale,
  theme,
  children,
}: {
  /**
   * **What makes `:lang(zh)` match, and therefore what makes half the type system real**
   * (#153).
   *
   * `app/layout.tsx` writes `lang` on `<html>` and the whole per-script half of
   * `globals.css` hangs off it — the display, section, subhead, group and quiet tiers each
   * have a second rule under `:lang(zh)`, and `.field-label` has had one since ADR-0019.
   * This ground had no `lang` at all, so *nothing* in the layout project or the contact
   * sheet had ever matched one of them: both locales were drawn with the Latin rules and
   * told apart only by which strings they held. A contact sheet somebody eyeballs
   * `zh-Hans` on first, under an ADR whose standing instruction is to judge that script
   * first, was photographing the other script's type.
   *
   * It is the same fault ADR-0019 keeps finding one layer out each time — the values were
   * never wrong, the list of things anybody measured was too short — and the fix is the
   * same shape: it is a parameter of the shared wrapper, so a screen added to the record
   * gets it from whatever already draws it.
   */
  locale: Locale;
  theme: Theme;
  children: React.ReactNode;
}) {
  return (
    <div
      lang={locale}
      className={`${theme === "dark" ? "dark " : ""}bg-background text-foreground`}
    >
      {children}
    </div>
  );
}

/**
 * A whole `(app)` page, which is the component every page really is: its own top line, then
 * the body under it. A name of its own because `Screen` here is the wrapper above, and with
 * a top line to fall back on for the suites that compose one part of a page and are not
 * about what stands over it.
 */
export function Body({ top = itemTop, children }: { top?: Top; children: React.ReactNode }) {
  return <Page top={top}>{children}</Page>;
}

/**
 * One of an Org Admin's pages in **Settings**, in the frame its page draws. The money layer
 * is on for the widest row of pages, except on the free plan itself.
 */
export function SettingsBody({
  moneyLayer = true,
  at,
  children,
}: {
  at: SettingsPageName;
  moneyLayer?: boolean;
  children: React.ReactNode;
}) {
  return (
    <SettingsScreen at={at} moneyLayer={moneyLayer} orgId="org-example">
      {children}
    </SettingsScreen>
  );
}

/** What prices are converted into, as the Foreign prices page says it: a sentence with a value in it. */
function ConvertedInto({ currency }: { currency: string }) {
  const t = useTranslations("currencyConversion");

  return <p className="text-muted-foreground">{t("description", { currency })}</p>;
}

/** The page gets these words on the server. Here they come from the screen's locale. */
function BillingFacts(props: Omit<React.ComponentProps<typeof PlanFacts>, "t">) {
  const t = useTranslations("billing");

  return <PlanFacts t={t} {...props} />;
}

/**
 * The day a free trial ran out, as the Billing screen says it.
 *
 * A component rather than a string read off `m`, because the raw message pasted into the
 * markup would draw its ICU source rather than the words a reader sees, and it formats the instant rather than taking a formatted string, because the
 * whole point of `instantDayFormat` is that a moment's *day* is a question only the org's
 * timezone answers, and a fixture that pre-rendered the date would measure a screen
 * nobody's timezone produces.
 */
function BillingTrialEnded({ endedAt }: { endedAt: string }) {
  const t = useTranslations("billing");
  const format = useFormatter();

  return (
    <p className="text-muted-foreground">
      {t("trial.ended", {
        date: format.dateTime(new Date(endedAt), instantDayFormat("Asia/Bangkok")),
      })}
    </p>
  );
}

/** The rows an Item folds away and the Details band, all of them shut. */
const foldedAway = "details > summary, .item-row button[aria-expanded=false]";

/**
 * A screen with something on it already pressed, for what only a press opens. Pressed and not
 * opened by a prop, so that no part of the app carries one for the tests' sake.
 */
function Pressed({
  all,
  first,
  pick,
  children,
}: {
  /** Everything this matches, at once. */
  all?: string;
  /** Then the first thing this matches. */
  first?: string;
  /** And then the choice made in the first `<select>` this matches. */
  pick?: [select: string, value: string];
  children: React.ReactNode;
}) {
  const ground = useRef<HTMLDivElement>(null);
  // What `all` opens has to be drawn before anything in it can be pressed.
  const [opened, setOpened] = useState(all === undefined);

  useEffect(() => {
    const selector = opened ? first : all;
    if (selector === undefined) return;

    const matched = [...ground.current!.querySelectorAll<HTMLElement>(selector)];

    if (matched.length === 0) throw new Error(`nothing to press matches ${selector}`);
    for (const target of opened ? matched.slice(0, 1) : matched) target.click();

    // eslint-disable-next-line react-hooks/set-state-in-effect -- the second press waits for what the first one drew
    setOpened(true);
  }, [all, first, opened]);

  const [select, value] = pick ?? [];

  useEffect(() => {
    if (!opened || select === undefined || value === undefined) return;

    const picked = ground.current!.querySelector<HTMLSelectElement>(select);

    if (picked === null) throw new Error(`nothing to pick in matches ${select}`);
    picked.value = value;
    picked.dispatchEvent(new Event("change", { bubbles: true }));
  }, [opened, select, value]);

  return (
    <div ref={ground} className="contents">
      {children}
    </div>
  );
}

/**
 * A page with a panel over it, the two side by side as `(app)/layout.tsx` draws them: the
 * panel stands outside the frame, because the frame is what goes out of reach under it.
 */
function Over({
  page,
  at = `/tenders/${tender.id}`,
  children,
}: {
  page: React.ReactNode;
  /** The address of that page. */
  at?: string;
  children: React.ReactNode;
}) {
  const [ground, setGround] = useState<HTMLElement | null>(null);

  return (
    <BeneathProvider value={at}>
      <span
        hidden
        ref={(mark) => {
          if (mark) setGround(mark.closest("[data-app-frame]")!.parentElement);
        }}
      />
      {page}
      {ground === null ? null : createPortal(children, ground)}
    </BeneathProvider>
  );
}

/** My work as its page draws it. */
function myWork(m: Messages, rows: MyWorkRow[] = myWorkRows) {
  return (
    <Page flush top={{ kind: "title", title: m.myWork.title, mark: true }}>
      <MyWorkList items={rows} today={myWorkToday} />
    </Page>
  );
}

/** The suppliers as their page draws them. */
function supplierList(
  m: Messages,
  list: { suppliers: ListedSupplier[]; waiting: WaitingAsk[]; search?: string },
) {
  const { search = "" } = list;

  return (
    <Page
      flush
      top={{
        kind: "title",
        title: m.suppliers.title,
        mark: true,
        tools: <SupplierTools search={search} />,
        over: search === "" ? undefined : <SearchInUse search={search} />,
      }}
    >
      <SupplierList {...list} search={search} today={suppliersToday} />
    </Page>
  );
}

/** The client request of the suppliers' screens, as its Owner sees it. */
function lampLine(asked = waitingAsks[0].supplier) {
  const view = madeUpRequest(
    [
      anItem({ id: "blade", productName: "Cutting blade, 150 mm", quantity: 40, assignees: [mali] }),
      anItem({ id: "sensor", productName: "Photo sensor, M18", quantity: 12, assignees: [mali] }),
      anItem({ id: "belt", productName: "Conveyor belt, 300 mm", quantity: 4, assignees: [mali, anan] }),
      anItem({ id: "roller", productName: "Pressure roller, 42 mm", quantity: 6, assignees: [anan] }),
    ],
    {
      tender: {
        reference: "T-1015", clientName: "Siam Lamp Works", title: "Lamp line spare parts",
        dateReceived: "2027-01-08", internalQuoteDeadline: "2027-01-18", clientSubmissionDeadline: "2027-01-20",
      },
    },
  );

  return (
    <RequestScreen
      view={{
        ...view,
        asks: [
          { ...waitingAsks[0], supplier: asked },
          waitingAsks[1],
          { ...waitingAsks[0], itemId: "roller", supplierId: "ningbo", supplier: "Ningbo Hengli Blades" },
          { ...waitingAsks[1], itemId: "roller" },
        ],
      }}
      readerId={mali.id}
      asked={{ item: null, people: null }}
      today={suppliersToday}
    />
  );
}

function whomToAsk(suggested = askables) {
  return (
    <AddQuote
      item={{
        ...quotedItem(), reference: "T-1015", clientName: "Siam Lamp Works", number: 2,
        internalQuoteDeadline: "2027-01-18", isLate: false, productName: "Photo sensor, M18",
        quantity: 12, unit: "piece", description: null, materialCode: null,
        clientRequestNumber: null, pictures: [], today: suppliersToday,
      }}
      itemId="sensor"
      defaults={blankQuote({ unit: "piece", today: suppliersToday, reportingCurrency: "THB" })}
      reportingCurrency="THB"
      photoAllowance={null}
      asking={{ suggested, picked: null, mayAsk: true, today: suppliersToday }}
      noSupplier={[]}
      assignees={[mali]}
      readerId={mali.id}
    />
  );
}

/** What the panel says about the Item, with every line it can have. */
function quotedItem(): QuotedItemFacts {
  return {
    tenderId: tender.id,
    reference: tender.reference,
    clientName: tender.clientName,
    internalQuoteDeadline: tender.internalQuoteDeadline,
    isLate: tender.internalQuoteDeadline < fixtureToday,
    number: 1,
    productName: gloves.productName,
    quantity: gloves.quantity,
    unit: gloves.unit,
    description: gloves.description,
    materialCode: gloves.materialCode,
    clientRequestNumber: gloves.clientRequestNumber,
    pictures: imagesOn(gloves.id),
    today: fixtureToday,
  };
}

function addingAPrice({
  item = quotedItem(),
  noSupplier = [],
  readerId = "user-nok",
}: { item?: QuotedItemFacts; noSupplier?: NoSupplierFound[]; readerId?: string } = {}) {
  return (
    <AddQuote
      item={item}
      itemId={gloves.id}
      defaults={blankQuote({
        unit: item.unit,
        today: fixtureToday,
        reportingCurrency: tender.reportingCurrency,
      })}
      reportingCurrency={tender.reportingCurrency}
      photoAllowance={null}
      noSupplier={noSupplier}
      assignees={gloves.assignees}
      readerId={readerId}
    />
  );
}

function correctingAPrice({
  item = quotedItem(),
  quote = gloveQuotes[0],
  isStale = false,
}: { item?: QuotedItemFacts; quote?: Quote; isStale?: boolean } = {}) {
  return (
    <CorrectQuote
      item={item}
      itemId={gloves.id}
      quoteId={quote.id}
      supplierId={quote.supplierId}
      defaults={quoteAsSubmitted(quote)}
      conversion={{
        amount: quote.unitPriceReporting,
        rate: quote.fxRateApplied,
        asOf: quote.fxRateAsOf,
        isStale,
      }}
      finder={quote.sourcedByName}
      isSelected
      photos={quotePhotos.get("q1a")!}
      photoAllowance={null}
      reportingCurrency={tender.reportingCurrency}
      openMore
    />
  );
}

/** The list as its page draws it, its rows put in their groups the way `listWorklist` does. */
function listScreen({
  filter,
  rows,
  onList = 0,
  finished,
  suppressedMissed = 0,
}: {
  filter: WorklistFilter;
  rows: WorklistRow[];
  onList?: number;
  /** How many finished there are, where that is more than are drawn. */
  finished?: number;
  suppressedMissed?: number;
}) {
  const worklist: Worklist = {
    sections: requestGroups.map((group) => {
      const tenders = rows.filter((row) => row.state.group === group);

      return {
        group,
        tenders,
        total: (group === "finished" ? finished : undefined) ?? tenders.length,
      };
    }),
    total: Math.max(onList, rows.length),
    onList: Math.max(onList, rows.length),
    matched: rows.length,
    suppressedMissed,
  };

  return (
    <ListScreen
      filter={filter}
      worklist={worklist}
      names={shortNames(members)}
      today={fixtureToday}
      timezone="Asia/Bangkok"
    />
  );
}

/** One client request as its page draws it. */
function requestScreen(
  view: RequestView,
  {
    readerId = "user-somchai",
    item = null,
    people = null,
  }: { readerId?: string; item?: string | null; people?: string | null } = {},
) {
  return (
    <RequestScreen view={view} readerId={readerId} asked={{ item, people }} today={fixtureToday} />
  );
}

/** A Tender's own top line: the way back to the list, and the reference it is known by. */
export function tenderTop(m: Messages): Top {
  return { kind: "back", href: "/tenders", label: m.tenders.title, here: "TR-2026-0142" };
}

/** One Item's: the longest of them, since a product name is whatever the client called it. */
export const itemTop: Top = {
  kind: "back",
  href: "/tenders/8f14e45f",
  label: "TR-2026-0142",
  here: "Nitrile examination glove, powder-free, size M",
};

/* ============================ fixtures ============================ */

/** The company these screens are about, which nobody made up a short name for. */
const company = "Siam Harbor Trading (Thailand) Co., Ltd.";

/** An Org Admin in more than one company, one of them named with nowhere to wrap. */
export const administrator: Account = {
  name: "Somchai Prasertkul",
  orgs: [
    { id: "org-harbor", name: company },
    { id: "org-marine", name: "HarborMarineSupplyAndProcurementServices(Thailand)" },
  ],
  activeOrgId: "org-harbor",
  isOrgAdmin: true,
  // What somebody who has never chosen holds, and the longest of the three in both scripts.
  theme: "system",
};

/** Somebody who administers nothing and belongs to one company, which is nearly everybody. */
export const member: Account = {
  ...administrator,
  name: "Nok Wattanapong",
  orgs: administrator.orgs.slice(0, 1),
  isOrgAdmin: false,
};

/** An Org Admin whose own name and whose company's are each one word, longer than a phone. */
const unbroken: Account = {
  ...administrator,
  name: "Wongsuwannakhetphatthanaratchakitcharoenphatthanakul-Srisuriyawongse",
  orgs: [
    { id: "org-long", name: "HarborMarineSupplyProcurementAndLogisticsServicesInternational" },
  ],
  activeOrgId: "org-long",
};

/** Wider than the panel is at 1024px, and told apart from its neighbour by its end alone. */
const unbrokenProduct =
  "SelfAligningSphericalRollerBearingTaperedBoreReinforcedCageLowFrictionSealsStainlessSteelHousingUnit22230CCKW33C3";

/** The reader first, whose own button is the longest one: then one on the Item, and one not. */
const unbrokenMembers: Member[] = [
  { id: "user-reader", name: "Wongsuwannakhetphattana" },
  { id: "user-second", name: "WongsuwannakhetphatthanaratchakitcharoenphatthanakulSrisuriyawongse" },
  { id: "user-third", name: "SrisuriyawongseWongsuwannakhetphatthanaratchakitcharoenphatthanakul" },
];

const members: Member[] = [
  { id: "user-somchai", name: "Somchai Prasertkul" },
  { id: "user-nok", name: "Nok Wattanapong" },
  { id: "user-wei", name: "Wei Zhang" },
  // Not on this Tender, so the enrol-yourself picker has somebody left to name.
  { id: "user-ploy", name: "Ploy Sirikanya" },
];

/**
 * The Owner picker's options on both of the Owner's forms.
 *
 * `ownerOptions` builds these in the app and is `server-only`, so they are written out
 * here rather than computed — the same reason `SheetItem` is a type import at the head of
 * this file.
 *
 * **Every one of them current, and the `former` label deliberately not composed.** A
 * Tender whose Owner has since been disabled draws that Owner as *"… (no longer a
 * member)"*, which is the longest string the picker can hold — but `NativeSelect` is
 * `w-full min-w-0`, so an option's text is not a width this record could measure either
 * way. Composing a departed Owner here would buy a longer string that changes no
 * rectangle, and would cost the fixture its agreement with `tender`, whose Owner is one
 * of the four members above.
 */
const ownerChoices: OwnerOption[] = members.map((member) => ({
  ...member,
  former: false,
}));

/**
 * The org as the People screen reads it: one Org Admin, one ordinary member, one already
 * Disabled, and one with no `wecom_userid` recorded.
 *
 * The four together are the widest that screen gets — both badges are drawn, and the Test
 * Mention control is drawn in both of its states — which is what a row measured at 390px
 * has to hold. The names are the same colleagues the pickers elsewhere in this file name,
 * because two fixtures naming two different orgs would photograph as two products.
 */
const memberships: Membership[] = [
  {
    id: "user-somchai",
    name: "Somchai Prasertkul",
    email: "somchai@taihue.example",
    wecomUserid: "SomchaiP",
    isOrgAdmin: true,
    isAccountant: false,
    disabledAt: null,
  },
  {
    id: "user-nok",
    name: "Nok Wattanapong",
    email: "nok@taihue.example",
    wecomUserid: "NokW",
    isOrgAdmin: false,
    isAccountant: false,
    disabledAt: null,
  },
  {
    id: "user-wei",
    name: "Wei Zhang",
    email: "wei@taihue.example",
    // Nobody has recorded one, so the Test Mention control is drawn in the state that
    // cannot be pressed — which is the half of that row an org with a new colleague in it
    // actually sees.
    wecomUserid: null,
    isOrgAdmin: false,
    isAccountant: false,
    disabledAt: null,
  },
  {
    id: "user-ploy",
    name: "Ploy Sirikanya",
    email: "ploy@taihue.example",
    wecomUserid: "PloyS",
    isOrgAdmin: false,
    isAccountant: false,
    disabledAt: "2026-07-30T02:11:00Z",
  },
];

/**
 * The day the list and the page of a client request are read against.
 *
 * **Fixed, and it has to be.** Both say "late", and leave the year off a day of this year,
 * depending on the day they are asked, and a fixture that asked the real clock would
 * photograph different words every morning and change the width of the thing the layout guard
 * is measuring. ADR-0010 already bans a bare `new Date()` under `src/` and says why; a
 * fixture has a boundary too, and this is it.
 */
export const fixtureToday = "2026-08-19";

/** One Item of a row, as the reader of the list may know it. */
const asked = (over: Partial<StepItem> = {}): StepItem => ({
  id: "item",
  outcome: null,
  finders: ["user-nok", "user-wei"],
  priced: false,
  noSupplier: false,
  ...over,
});

const times = (count: number, over: Partial<StepItem> = {}) =>
  Array.from({ length: count }, (_unused, index) => ({ ...asked(over), id: `item-${index}` }));

/**
 * One row, its group, step, count and date worked out by the app's own rule, so that a row here
 * cannot say something no row in the app could.
 */
function row(
  over: Partial<WorklistRow> & { id: string; clientName: string },
  stepItems: StepItem[],
  readerId = "user-somchai",
): WorklistRow {
  const summary = {
    reference: "T-1042",
    title: "Medical consumables, Q3 2026",
    dateReceived: "2026-08-01",
    internalQuoteDeadline: "2026-08-20",
    clientSubmissionDeadline: "2026-08-28",
    expectedDecisionDate: null,
    ownerUserId: "user-somchai",
    ownerName: "Somchai Prasertkul",
    notes: null,
    submittedAt: null,
    reportingCurrency: "THB",
    progress: "sourcing" as const,
    notYetSourced: 0,
    finishedAt: null,
    ...over,
  };
  const isOwner = summary.ownerUserId === readerId;

  return {
    ...summary,
    itemCount: stepItems.length,
    assigneeUserIds: [...new Set(stepItems.flatMap((item) => item.finders))],
    isOwner,
    state: requestState(
      { ...summary, items: stepItems },
      { id: readerId, isOwner, priceSheet: "yes" },
      fixtureToday,
    ),
  };
}

/** Nothing invented: the references typed in before the app numbered them ran this long. */
const unbrokenWords = {
  reference: "TR20260142MOPHDMSCENTRALPROCUREMENT0098",
  clientName: "ChulalongkornMemorialHospitalProcurementDepartment",
  title: "NitrileExaminationGlovesPowderFreeSizeMediumNonSterile",
};

const unbrokenRow = row({ id: "row-unbroken", ...unbrokenWords }, times(12));

/** The pinned group's one row, carrying the longest words the list ever says. */
const deadRow = row(
  {
    id: "row-missed",
    ...unbrokenWords,
    internalQuoteDeadline: "2026-04-01",
    clientSubmissionDeadline: "2026-04-13",
  },
  times(12, { finders: [] }),
);

/** One row for each thing the list can ask, and for each place a client request can be. */
const everyRow: WorklistRow[] = [
  deadRow,
  row({ id: "row-ask", clientName: "Bangkok Metropolitan Administration" }, times(3, { finders: [] })),
  row(
    { id: "row-late", clientName: "Siriraj Hospital, Faculty of Medicine", internalQuoteDeadline: "2026-08-14" },
    [...times(140, { priced: true, chosen: true }), ...times(60)],
  ),
  row({ id: "row-choose", ...unbrokenWords }, times(200, { priced: true })),
  row(
    { id: "row-unfound", clientName: "Phuket Marina Services" },
    [asked({ noSupplier: true }), asked({ id: "b", priced: true, chosen: true, sold: true })],
  ),
  row(
    { id: "row-sheet", clientName: "Chao Phraya Dredging" },
    times(4, { priced: true, chosen: true, sold: true }),
  ),
  row(
    { id: "row-add", clientName: "Laem Chabang Port Authority", ownerUserId: "user-wei", ownerName: "Wei Zhang" },
    times(6, { finders: ["user-somchai"] }),
  ),
  unbrokenRow,
  row(
    { id: "row-owner", ...unbrokenWords, ownerUserId: "user-gone", ownerName: "Napatsorn Rattanakosin" },
    times(2),
  ),
  row(
    { id: "row-sent", clientName: "Rayong Refinery", submittedAt: "2026-08-10T03:00:00Z" },
    [asked({ priced: true, chosen: true }), asked({ id: "b", outcome: "won", priced: true, chosen: true })],
  ),
  row(
    {
      id: "row-won",
      ...unbrokenWords,
      submittedAt: "2025-12-20T03:00:00Z",
      finishedAt: "2025-12-29T03:00:00Z",
    },
    [asked({ outcome: "won" }), asked({ id: "b", outcome: "lost" })],
  ),
  row(
    { id: "row-cancelled", clientName: "Hat Yai Water Works", finishedAt: "2026-08-02T03:00:00Z" },
    times(2, { outcome: "cancelled" }),
  ),
];

/**
 * The Tender's Items — several of them, because a Tender with one on it is not the case
 * the Assignee's reduced screens are for (#94).
 *
 * Everything below that is about an Item is derived from these rather than written out
 * again beside them: a `SourcingItem` is one of these carrying one reader's own work. Held
 * once, they cannot come to disagree about
 * what the client asked for.
 */
/**
 * Three on every Item, and the Owner one of them — the competing shape (ADR-0033).
 *
 * Two non-Owner Assignees are what make ADR-0020's reduction visible at all — it hides
 * a colleague's price, and an Item with one Assignee has no colleague to hide — and the
 * Owner is here because only an Assignee may enter a Quote (`CONTEXT.md`, **Assignee**).
 * Without that, the Owner's panel draws a form the page would have refused
 * them, and precedence is settled: a user who is both sees everything.
 */
const itemAssignees = [
  { id: "user-somchai", name: "Somchai Prasertkul" },
  { id: "user-nok", name: "Nok Wattanapong" },
  { id: "user-wei", name: "Wei Zhang" },
];

const items: TenderItem[] = [
  {
    id: "item-gloves",
    productName: "NitrileExaminationGlovesPowderFreeSizeMediumNonSterile",
    description:
      "Non-sterile, TFDA registration number to be quoted alongside every line.",
    quantity: 40000,
    unit: "piece",
    materialCode: "MATERIALCODENITRILE00001234567890",
    clientRequestNumber: "PR-2026-08-000142-REVISED",
    outcome: null,
    outcomeAt: null,
    assignees: itemAssignees,
  },
  {
    id: "item-masks",
    productName: "SurgicalFaceMaskThreePlyTypeIIRWithEarloopsNonSterile",
    description: null,
    quantity: 2000,
    unit: "box of 50",
    materialCode: null,
    clientRequestNumber: null,
    outcome: null,
    outcomeAt: null,
    assignees: itemAssignees,
  },
  {
    id: "item-syringes",
    productName: "Disposable syringe, 5ml, luer lock",
    description: null,
    quantity: 12000,
    unit: "piece",
    materialCode: null,
    clientRequestNumber: null,
    outcome: null,
    outcomeAt: null,
    assignees: itemAssignees,
  },
  /* The Item every offer on which the Owner ruled out (#167), and the only reason this
     fixture has a fourth: the banner that says so is drawn on an Item whose quote table
     is gone, which no arrangement of the three above can reach — the gloves and the
     syringes are the two the ranked table is measured on, and the masks are folded away
     behind a selection.

     The client's line is explicit about two things — sterile, and wrapped one to a pad —
     and that is what makes ruling out on **fit** plausible here rather than an Owner
     being difficult. Sourced by all three Assignees, so nobody owes a price on
     it: they went and found offers, and what the Item needs now is more of them. That
     nothing on their screens says so is ADR-0032's accepted silence and #168's. */
  {
    id: "item-pads",
    productName: "Alcohol prep pad, 70% isopropyl, individually wrapped, sterile",
    description: "Sterile, one pad per sachet. Bulk tubs are not acceptable.",
    quantity: 100000,
    unit: "piece",
    materialCode: null,
    clientRequestNumber: null,
    outcome: null,
    outcomeAt: null,
    assignees: itemAssignees,
  },
];

/** A list with nothing wrong with it, and the unbroken runs a client really sends. */
const cleanList = [
  "Item\tSpecification\tQty\tUnit\tMaterial code\tRequest no.",
  "ElastomericRespiratorHalfFacepieceReusableMedium\tWith exhalation valve\t1200\tCartonOfTwentyFourInnerBoxesEachContainingFifty\tMATERIALCODERESPIRATOR0000987654321\tPR-2026-08-000142",
  ...Array.from({ length: 11 }, (_unused, index) => `Gauze swab ${index + 1}\t\t50\tbox\tGS-${index + 1}\t`),
].join("\n");

/** One line for each thing that can be wrong with one, and one with nothing. */
const markedList = [
  "Item\tQty\tUnit\tMaterial code",
  "ElastomericRespiratorHalfFacepieceReusableMedium\t\tCartonOfTwentyFourInnerBoxesEachContainingFifty\tMATERIALCODERESPIRATOR0000987654321",
  "Surgical cap\t10-20\tbox\tSC-1",
  "\t40\tbox\tXX-1",
  "Shoe cover\t300\t\tSH-1",
  "Gauze swab\t50\tbox\tGS-1",
].join("\n");

/** The Item every panel in the record is about, named rather than indexed at each site. */
const gloves = items[0];

const suppliersToday = "2027-01-14";

const nobody = { contactPerson: "", phone: "", lineId: "", wechatId: "", email: "" };

const listedSuppliers: ListedSupplier[] = [
  {
    ...nobody, id: "bang-phli", name: "Bang Phli Sensors", sells: "Sensors, switches",
    contactPerson: "Nid", lineId: "@sample-nid",
    price: { item: "Photo sensor, M18", amount: 640, currency: "THB", on: "2026-11-18" },
  },
  {
    ...nobody, id: "bangna", name: "Bangna Belts", sells: "Drive belts, conveyor belts",
    contactPerson: "Somsak", phone: "02-000-0002",
    price: { item: "Rubber drive belt, 50 mm", amount: 420, currency: "THB", on: "2027-01-04" },
  },
  {
    ...nobody, id: "lat-krabang", name: "Lat Krabang Cleaners", sells: "Cleaning fluids",
    contactPerson: "Front desk", email: "sales@lk-cleaners.example", price: null,
  },
  {
    ...nobody, id: "ningbo", name: "Ningbo Hengli Blades", sells: "Blades, rollers",
    contactPerson: "Chen Yu", wechatId: "sample-hengli",
    price: { item: "Pressure roller, 42 mm", amount: 145, currency: "CNY", on: "2027-01-03" },
  },
  {
    ...nobody, id: "rung-rueang", name: "Rung Rueang Parts", sells: "Motors, gearboxes, sensors",
    contactPerson: "Wichai", phone: "02-000-0004",
    price: { item: "Gear motor, 90 W, 220 V", amount: 3900, currency: "THB", on: "2027-01-04" },
  },
  {
    ...nobody, id: "thana", name: "Thana Tools", sells: "Blades, springs, tape head parts",
    contactPerson: "Ploy", lineId: "@sample-ploy", phone: "02-000-0001", email: "ploy@thana-tools.example",
    price: { item: "Cutting blade, 120 mm", amount: 185, currency: "THB", on: "2027-01-04" },
  },
];

const askables: Askable[] = [
  { ...listedSuppliers[0], askedOn: suppliersToday, isPriced: false },
  { ...listedSuppliers[4], price: null, askedOn: null, isPriced: false },
];

const waitingAsks: WaitingAsk[] = [
  {
    itemId: "blade", item: "Cutting blade, 150 mm", tenderId: "lamp-line", reference: "T-1015",
    supplierId: "thana", supplier: "Thana Tools", askedOn: "2027-01-11",
  },
  {
    itemId: "sensor", item: "Photo sensor, M18", tenderId: "lamp-line", reference: "T-1015",
    supplierId: "bang-phli", supplier: "Bang Phli Sensors", askedOn: suppliersToday,
  },
];

const supplierPrice: SupplierPage["prices"][number] = {
  id: "price-1", item: "Cutting blade, 120 mm", amount: 185, currency: "THB", unit: "piece",
  leadTimeDays: 5, on: "2027-01-04", tenderId: "tape-heads", reference: "T-1012", standing: "ordered",
};

const supplierView: SupplierPage = {
  supplier: {
    id: "thana", version: 3, name: "Thana Tools", otherName: "", sells: "Blades, springs, tape head parts",
    country: "Thailand", contactPerson: "Ploy, sales", phone: "02-000-0001", lineId: "@sample-ploy",
    wechatId: "", email: "ploy@thana-tools.example",
    goodToKnow: "Answers fastest on LINE, before noon. No delivery on Saturdays.\nPayment 30 days after delivery.",
    legalName: "Thana Tools Co., Ltd.", address: "99/2 Sample Road, Bangkok 10000",
    taxNumber: "0-0000-00000-00-0", branch: "Head office",
  },
  usualDays: 2,
  prices: [
    supplierPrice,
    { ...supplierPrice, id: "price-2", item: "Tape head spring set", amount: 95, unit: "set" },
    {
      ...supplierPrice, id: "price-3", item: "Pressure roller, 40 mm", amount: 890, leadTimeDays: 14,
      standing: "not_chosen",
    },
    {
      ...supplierPrice, id: "price-4", amount: 190, leadTimeDays: 7, on: "2026-11-18", tenderId: "older",
      reference: "T-0987", standing: "not_chosen",
    },
  ],
  orders: [
    {
      id: "order-1", number: "PO202701120001", on: "2027-01-12", deliverBy: "2027-01-22", isSent: true,
      tenderId: "tape-heads", reference: "T-1012", isOwner: true, total: "6912.20", currency: "THB",
    },
  ],
};

/**
 * My work's rows: three Items one Assignee has not answered for, at the three urgencies
 * the row can carry.
 *
 * Built from `items` rather than written out again, so the product names here and the
 * ones the panels draw cannot come to disagree. Two of the three are the
 * unbroken runs a client really supplies — a row that has to break a 53-character product
 * name *and* a reference with no space in it is the case that pushes this screen sideways
 * at 390px, and it is the ordinary case rather than the invented one.
 *
 * The alarm row is a deadline already gone by, which is the reading `sourcingDeadlineStatus`
 * gives an Item its own Assignee is late on. Its lamp and its sentence are the loudest
 * thing here and they are drawn together, so a screen that lost one would be measured
 * with the other still in it.
 */
const myWorkRows: MyWorkRow[] = [
  {
    itemId: items[0].id,
    tenderId: "8f14e45f-ceea-4d67-b4a7-4c5e2f6a1b90",
    productName: items[0].productName,
    clientName: "ChulalongkornMemorialHospitalProcurementDepartment",
    reference: "TR20260142MOPHDMSCENTRALPROCUREMENT0098",
    internalQuoteDeadline: "2026-08-07",
    status: { tone: "alarm", days: -5 },
  },
  {
    itemId: items[1].id,
    tenderId: "8f14e45f-ceea-4d67-b4a7-4c5e2f6a1b90",
    productName: items[1].productName,
    clientName: "Bangkok Metropolitan Administration",
    reference: "TR-2026-0142",
    internalQuoteDeadline: "2026-08-13",
    status: { tone: "signal", days: 1 },
  },
  {
    itemId: items[2].id,
    tenderId: "1c9d3b77-0a52-4c1e-9f88-2b6d4e7a5c31",
    productName: items[2].productName,
    clientName: "Siriraj Hospital, Faculty of Medicine",
    reference: "TR-2026-0151",
    internalQuoteDeadline: "2026-09-30",
    status: { tone: "calm", days: 49 },
  },
];

/** The day those three are read against. */
const myWorkToday = "2026-08-12";

/** Two files: one with a name that has nothing in it to break at. */
const ownerFiles: TenderFile[] = [
  {
    id: "file-specification",
    name: "Specification_sterile_consumables_fiscal_year_2026_final_signed_copy.pdf",
    byteSize: 3_460_300,
    uploadedAt: "2026-08-02T03:00:00Z",
    uploadedByName: "Somchai Prasertkul",
    mayRemove: true,
  },
  {
    id: "file-list",
    name: "产品清单 2026.xlsx",
    byteSize: 48_200,
    uploadedAt: "2026-08-01T03:00:00Z",
    uploadedByName: "Nok",
    mayRemove: true,
  },
];

/** Several made-up files with made-up uploader names, for the files contact sheet entries. */
const contactSheetFiles: TenderFile[] = [
  {
    id: "file-northstar-spec",
    name: "NorthstarClinic_SterileConsumables_Specification_2026_FinalSignedCopy.pdf",
    byteSize: 3_460_300,
    uploadedAt: "2026-08-02T20:00:00Z",
    uploadedByName: "Ari Somsak",
    mayRemove: true,
  },
  {
    id: "file-northstar-list",
    name: "北星诊所二零二六年度医用耗材采购清单.xlsx",
    byteSize: 48_200,
    uploadedAt: "2026-08-01T14:30:00Z",
    uploadedByName: "Mei Lin",
    mayRemove: true,
  },
  {
    id: "file-delivery-notes",
    name: "Delivery_and_packing_notes.docx",
    byteSize: 215_040,
    uploadedAt: "2026-07-31T09:15:00Z",
    uploadedByName: "Danai Wattana",
    mayRemove: false,
  },
  {
    id: "file-ward-quantities",
    name: "Ward_quantities_Q3.xls",
    byteSize: 1_258_291,
    uploadedAt: "2026-07-30T05:00:00Z",
    uploadedByName: "Suda Kanya",
    mayRemove: true,
  },
];

/** The same two, to a reader who added only the second. */
const assigneeFiles = ownerFiles.map((file) => ({
  ...file,
  mayRemove: file.id === "file-list",
}));

export const tender: Tender = {
  id: "8f14e45f-ceea-4d67-b4a7-4c5e2f6a1b90",
  reference: "TR-2026-0142",
  clientName: "ChulalongkornMemorialHospitalProcurementDepartment",
  title: "Medical consumables and disposables, fiscal year 2026 Q3",
  dateReceived: "2026-08-01",
  internalQuoteDeadline: "2026-08-20",
  clientSubmissionDeadline: "2026-08-28",
  expectedDecisionDate: null,
  ownerUserId: "user-somchai",
  ownerName: "Somchai Prasertkul",
  submittedAt: null,
  // What this Tender opened in (ADR-0036), and what every converted figure on the
  // contact sheet is drawn in. THB rather than anything else because the fixture prices
  // below are the ones #27 measured in baht, and this is a rename rather than a
  // re-pricing: the digits and the currency they were computed in both stay put.
  reportingCurrency: "THB",
  // Free text somebody typed, which is the fact on this grid that can be any length.
  notes:
    "Client asked for the TFDA registration numbers alongside every line, and confirmation that gloves are non-sterile.",
  items,
};

/**
 * Every Quote on the Tender, from each of its Assignees — the Item's whole record, which
 * is what the Owner is handed and what the two reduced screens are a subset of (ADR-0020).
 *
 * **Five on each undecided Item, because five is what a Tender carries.** The number is
 * the Owner's, given during the triage session on
 * [#151](https://github.com/Mikepeerawit-com/tender-tracker/issues/151) and the only
 * source there is — nothing is in production, so no query answers this. It was three and
 * two until [#157](https://github.com/Mikepeerawit-com/tender-tracker/issues/157) raised
 * it, which is why ADR-0030 could state its headline share as arithmetic on measured card
 * heights and can now state it as a measurement. The masks stay at two: a decided Item is
 * folded away on the sheet, so what it holds is a count on a chip rather than a column of
 * cards, and inventing rows behind a fold nobody opens would lengthen the run without
 * lengthening the screen.
 *
 * **The pads carry five too, and every one of them is ruled out.** Five is the number that
 * makes that Item worth drawing: it is ADR-0032's own arithmetic — five cards at 232–350px
 * becoming five lines — and the count the banner above them reads aloud. It is also the
 * one place in this record where five Quotes cost the screen almost nothing, which is the
 * whole of what ruling out is for.
 *
 * More than one person's on the first Item, because that is the only
 * arrangement in which the reduction is a visible thing at all: the Owner's copy of the
 * gloves screen lists five, and an Assignee's lists the two that are theirs. A fixture
 * with one Quote on it would photograph the same screen twice.
 *
 * **The awkward rows are meant to stay the minority.** Every Quote below that carries
 * something the sheet has to mark — a Stale Rate, an Alternative, a unit the Item is not
 * counted in — says so where it sits, and the ones added to reach five deliberately draw
 * none of those marks. An Item on which every row is exceptional is not the Item the Owner
 * reads.
 *
 * Every rate is frozen into the row as a real one is, and the THB figure is
 * `unitPrice × fxRateApplied` — the product the database computes, so that nothing here
 * is a number the app could not have produced.
 */
const everyQuote: Quote[] = [
  {
    id: "q1a",
    tenderItemId: "item-gloves",
    supplierId: "a-supplier",
    supplierName: "Shanghai Kindly Medical Instruments Co., Ltd.",
    unitPrice: 0.42,
    currency: "CNY",
    quotedUnit: "piece",
    unitPriceReporting: 2.124864,
    fxRateMid: 4.96,
    fxRateApplied: 5.0592,
    fxRateAsOf: "2026-08-11",
    fxRateIsStale: false,
    leadTimeDays: 30,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-12",
    sourcedByUserId: "user-nok",
    sourcedByName: "Nok Wattanapong",
    ruledOut: null,
  },
  /* An alternative, which is the widest row either quote list has: it carries a second
     product name under the supplier's — what the supplier actually priced, in their
     words, and therefore a string nobody here chose the length of. */
  {
    id: "q1b",
    tenderItemId: "item-gloves",
    supplierId: "a-supplier",
    supplierName: "Top Glove (Thailand) Co., Ltd.",
    unitPrice: 2.35,
    currency: "THB",
    quotedUnit: "piece",
    // A THB Quote stores both rates as 1 and is not converted at all.
    unitPriceReporting: 2.35,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-13",
    fxRateIsStale: false,
    leadTimeDays: 21,
    matchType: "alternative",
    alternativeProductName:
      "NitrileExaminationGlovePowderFreeSizeMediumBlueTFDARegistered",
    detailNotes: null,
    quotedAt: "2026-08-13",
    sourcedByUserId: "user-nok",
    sourcedByName: "Nok Wattanapong",
    ruledOut: null,
  },
  /* The other Assignee's, on the same Item — the row the Owner reads and the reduced
     screen never receives. It is here to be subtracted. */
  {
    id: "q1c",
    tenderItemId: "item-gloves",
    supplierId: "a-supplier",
    supplierName: "GuangzhouImproveMedicalInstrumentsCoLtd",
    unitPrice: 0.062,
    currency: "USD",
    quotedUnit: "piece",
    unitPriceReporting: 2.074272,
    fxRateMid: 32.8,
    fxRateApplied: 33.456,
    // A Stale Rate, and the cheapest row on the Item — which is the pair `tooCloseToCall`
    // exists for: it leads the next Quote by 2.4%, and a lead that narrow can be an
    // artifact of two rates frozen a week apart rather than a real difference in price.
    // It is what makes the working sheet draw a banner at all on this fixture.
    fxRateAsOf: "2026-08-04",
    fxRateIsStale: true,
    leadTimeDays: 45,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-11",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  /* Two ordinary Quotes, and ordinary is what they are for.

     The three above are each here because of something they carry — the Stale Rate, the
     Alternative, the second Assignee's row — and a fixture made only of those would draw
     an Item on which every row is exceptional. Real Items are mostly rows like these:
     an exact match, in the Item's own unit, at a rate frozen the same week as the rest,
     from a supplier nobody has quoted twice. They are priced above the pair the
     `tooCloseToCall` banner is about, so the lead it warns on stays the 2.4% between
     `q1c` and `q1a` and this Item still raises exactly the banner it did at three. */
  {
    id: "q1d",
    tenderItemId: "item-gloves",
    supplierId: "a-supplier",
    supplierName: "Zhejiang Yuanjin Medical Products Co., Ltd.",
    unitPrice: 0.45,
    currency: "CNY",
    quotedUnit: "piece",
    unitPriceReporting: 2.27664,
    fxRateMid: 4.96,
    fxRateApplied: 5.0592,
    fxRateAsOf: "2026-08-11",
    fxRateIsStale: false,
    leadTimeDays: 28,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-12",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  {
    id: "q1e",
    tenderItemId: "item-gloves",
    supplierId: "a-supplier",
    supplierName: "Ansell (Thailand) Ltd.",
    unitPrice: 2.31,
    currency: "THB",
    quotedUnit: "piece",
    unitPriceReporting: 2.31,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-14",
    fxRateIsStale: false,
    leadTimeDays: 14,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-14",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  {
    id: "q2a",
    tenderItemId: "item-masks",
    supplierId: "a-supplier",
    supplierName: "AnhuiZhongkeMedicalDevicesManufacturingCoLtd",
    unitPrice: 62.5,
    currency: "CNY",
    quotedUnit: "box of 50",
    unitPriceReporting: 316.2,
    fxRateMid: 4.96,
    fxRateApplied: 5.0592,
    fxRateAsOf: "2026-08-11",
    fxRateIsStale: false,
    leadTimeDays: 25,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-12",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  {
    id: "q2b",
    tenderItemId: "item-masks",
    supplierId: "a-supplier",
    supplierName: "Bangkok Safety Supplies Co., Ltd.",
    unitPrice: 340,
    currency: "THB",
    quotedUnit: "box of 50",
    unitPriceReporting: 340,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-14",
    fxRateIsStale: false,
    leadTimeDays: 7,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-14",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  {
    id: "q3a",
    tenderItemId: "item-syringes",
    supplierId: "a-supplier",
    supplierName: "Zhejiang Kangfu Medical Devices Co., Ltd.",
    unitPrice: 1.15,
    currency: "CNY",
    quotedUnit: "piece",
    unitPriceReporting: 5.81808,
    fxRateMid: 4.96,
    fxRateApplied: 5.0592,
    fxRateAsOf: "2026-08-11",
    fxRateIsStale: false,
    leadTimeDays: 35,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-12",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  /* The Owner's own, and the only Item they have priced — which is what leaves them
     owing the others.

     It is also **priced by the box against an Item the client buys by the piece**, which
     is the one thing the comparison sheet refuses to rank rather than quietly dividing by
     a hundred to get a comparable figure (ADR-0009). That refusal is the Item's
     `unit_mismatch` banner, and the only surface in the app drawn in `--destructive` over
     its own wash — so it is the one this fixture has to draw for #135's sweep to have
     seen it in the dark. */
  {
    id: "q3b",
    tenderItemId: "item-syringes",
    supplierId: "a-supplier",
    supplierName: "Siam Pharma Supply Co., Ltd.",
    unitPrice: 540,
    currency: "THB",
    quotedUnit: "box of 100",
    unitPriceReporting: 540,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-14",
    fxRateIsStale: false,
    leadTimeDays: 10,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-14",
    sourcedByUserId: "user-somchai",
    sourcedByName: "Somchai Prasertkul",
    ruledOut: null,
  },
  /* Three ordinary Quotes, for the reason the two on the gloves are ordinary — and here
     they are also what keeps the refusal above readable as a refusal. An Item whose only
     rows are the mismatched one and the one it poisons reads as a broken Item; an Item
     with four rankable Quotes on it that the sheet still declines to rank reads as the
     deliberate act ADR-0009 made it. The unit mismatch is unaffected by their number:
     one Quote in a unit the Item is not counted in stops the whole Item being ranked. */
  {
    id: "q3c",
    tenderItemId: "item-syringes",
    supplierId: "a-supplier",
    supplierName: "Jiangsu Zhengkang Medical Apparatus Co., Ltd.",
    unitPrice: 1.08,
    currency: "CNY",
    quotedUnit: "piece",
    unitPriceReporting: 5.463936,
    fxRateMid: 4.96,
    fxRateApplied: 5.0592,
    fxRateAsOf: "2026-08-11",
    fxRateIsStale: false,
    leadTimeDays: 40,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-12",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  {
    id: "q3d",
    tenderItemId: "item-syringes",
    supplierId: "a-supplier",
    supplierName: "Nipro (Thailand) Corporation Ltd.",
    unitPrice: 6.15,
    currency: "THB",
    quotedUnit: "piece",
    unitPriceReporting: 6.15,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-14",
    fxRateIsStale: false,
    leadTimeDays: 12,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-14",
    sourcedByUserId: "user-somchai",
    sourcedByName: "Somchai Prasertkul",
    ruledOut: null,
  },
  /* A second **Frozen Rate** in USD, and a live one. `q1c`'s is the app's other USD row
     and it is a **Stale Rate** — the last rate this app had stored, kept because
     Frankfurter could not be reached (`CONTEXT.md`), which is a fact about that morning
     and not about the rate's age. With only that row on file, stale would read as how
     this fixture stores dollars; with this one beside it, it reads as the exception it
     is. */
  {
    id: "q3e",
    tenderItemId: "item-syringes",
    supplierId: "a-supplier",
    supplierName: "Shandong Weigao Group Medical Polymer Co., Ltd.",
    unitPrice: 0.17,
    currency: "USD",
    quotedUnit: "piece",
    unitPriceReporting: 5.70486,
    fxRateMid: 32.9,
    fxRateApplied: 33.558,
    fxRateAsOf: "2026-08-12",
    fxRateIsStale: false,
    leadTimeDays: 35,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-13",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: null,
  },
  /* **Ruled out** (ADR-0032), and so the one price under this Item that stands last, in
     grey, with Reopen in place of Choose.

     On the syringes rather than the gloves, for two reasons. The gloves are the Item every
     panel is about, and a Quote added there lengthens screens that are about something else. And the syringes keep their `stop` banner this way: they are
     unrankable because `q3a` is priced by the box, so ruling *that* one out would take the
     app's only `--destructive` surface out of the record. Five still compete here, which is
     the count the note above is about. */
  {
    id: "q3f",
    tenderItemId: "item-syringes",
    supplierId: "a-supplier",
    supplierName: "GuangzhouImproveMedicalInstrumentsCoLtd",
    unitPrice: 0.16,
    currency: "USD",
    quotedUnit: "piece",
    unitPriceReporting: 5.36928,
    fxRateMid: 32.9,
    fxRateApplied: 33.558,
    fxRateAsOf: "2026-08-12",
    fxRateIsStale: false,
    leadTimeDays: 40,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-13",
    sourcedByUserId: "user-somchai",
    sourcedByName: "Somchai Prasertkul",
    // The run with nowhere to break, on the line that has least room for one: it stands
    // beside "Ruled out" and a button.
    ruledOut: {
      byUserId: "user-somchai",
      at: "2026-08-15T02:30:00Z",
      note: "Luer slip, not the luer lock the client specified",
    },
  },
  /* The pads: five offers, three Assignees, and the Owner judged none of them fit.

     Ordinary rows on purpose — no Stale Rate, no Alternative, no odd unit. The awkward rows
     are meant to stay the minority. What each one
     carries instead is its own reason, in the note, on **fit** every time: the two things
     the client's line is explicit about are the two things these suppliers got wrong.
     None is ruled out on price, which is the constraint ADR-0032 pins.

     Entry order is what the sheet draws them in, because a price ruled out has left the
     ordering the rows above are in. */
  {
    id: "q4a",
    tenderItemId: "item-pads",
    supplierId: "a-supplier",
    supplierName: "Siam Pharma Supply Co., Ltd.",
    unitPrice: 0.55,
    currency: "THB",
    quotedUnit: "piece",
    unitPriceReporting: 0.55,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-14",
    fxRateIsStale: false,
    leadTimeDays: 14,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-14",
    sourcedByUserId: "user-somchai",
    sourcedByName: "Somchai Prasertkul",
    ruledOut: {
      byUserId: "user-somchai",
      at: "2026-08-16T03:10:00Z",
      note: "Non-sterile. The client's line says sterile and this one does not.",
    },
  },
  {
    id: "q4b",
    tenderItemId: "item-pads",
    supplierId: "a-supplier",
    supplierName: "Jiangsu Zhengkang Medical Apparatus Co., Ltd.",
    unitPrice: 0.1,
    currency: "CNY",
    quotedUnit: "piece",
    unitPriceReporting: 0.50592,
    fxRateMid: 4.96,
    fxRateApplied: 5.0592,
    fxRateAsOf: "2026-08-14",
    fxRateIsStale: false,
    leadTimeDays: 35,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-14",
    sourcedByUserId: "user-nok",
    sourcedByName: "Nok Wattanapong",
    ruledOut: {
      byUserId: "user-somchai",
      at: "2026-08-16T03:12:00Z",
      note: "70% ethanol, not the isopropyl the line specifies.",
    },
  },
  {
    id: "q4c",
    tenderItemId: "item-pads",
    supplierId: "a-supplier",
    supplierName: "Hangzhou Sunmed Medical Instruments Co., Ltd.",
    unitPrice: 0.09,
    currency: "CNY",
    quotedUnit: "piece",
    unitPriceReporting: 0.455328,
    fxRateMid: 4.96,
    fxRateApplied: 5.0592,
    fxRateAsOf: "2026-08-14",
    fxRateIsStale: false,
    leadTimeDays: 35,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-15",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: {
      byUserId: "user-somchai",
      at: "2026-08-16T03:14:00Z",
      note: "Tub of 200, not individually wrapped.",
    },
  },
  {
    id: "q4d",
    tenderItemId: "item-pads",
    supplierId: "a-supplier",
    supplierName: "Bangkok Medline Co., Ltd.",
    unitPrice: 0.62,
    currency: "THB",
    quotedUnit: "piece",
    unitPriceReporting: 0.62,
    fxRateMid: 1,
    fxRateApplied: 1,
    fxRateAsOf: "2026-08-15",
    fxRateIsStale: false,
    leadTimeDays: 10,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-15",
    sourcedByUserId: "user-nok",
    sourcedByName: "Nok Wattanapong",
    ruledOut: {
      byUserId: "user-somchai",
      at: "2026-08-16T03:15:00Z",
      note: "Pad is 30 × 30 mm; the client asked for 65 × 30.",
    },
  },
  {
    id: "q4e",
    tenderItemId: "item-pads",
    supplierId: "a-supplier",
    supplierName: "Zhende Medical Co., Ltd.",
    unitPrice: 0.011,
    currency: "USD",
    quotedUnit: "piece",
    unitPriceReporting: 0.369138,
    fxRateMid: 32.9,
    fxRateApplied: 33.558,
    fxRateAsOf: "2026-08-15",
    fxRateIsStale: false,
    leadTimeDays: 45,
    matchType: "exact",
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-15",
    sourcedByUserId: "user-wei",
    sourcedByName: "Wei Zhang",
    ruledOut: {
      byUserId: "user-somchai",
      at: "2026-08-16T03:17:00Z",
      note: "Photographs show a bulk tub, whatever the line says.",
    },
  },
];

/** One Item's Quotes in entry order — unranked, the way `listQuotes` leaves them. */
function quotesOn(tenderItemId: string): Quote[] {
  return everyQuote.filter((quote) => quote.tenderItemId === tenderItemId);
}

/** The gloves Item's whole record: the Owner's list, and the Quote the edit screen corrects. */
const gloveQuotes = quotesOn(gloves.id);

/**
 * Who said they could not source what.
 *
 * Keyed by Item because a `NoSupplierFound` does not carry one: it is read per Item and is
 * one Assignee's own within it. Assignees compete rather than divide (ADR-0004), so one of
 * them failing is a fact about their suppliers and never a verdict on the Item — which is
 * why the masks carry a refusal and two Quotes at once.
 */
const refusals = new Map<string, NoSupplierFound[]>([
  [
    "item-masks",
    [
      {
        userId: "user-nok",
        name: "Nok Wattanapong",
        note: "Discontinued by the manufacturer; the two importers left both quote a minimum order of ten thousand.",
        createdAt: "2026-08-13T04:00:00Z",
      },
    ],
  ],
]);

/** Two people who answered "No supplier found" for one Item, the reader first. */
const givenUpTwice: NoSupplierFound[] = [
  ...refusals.get("item-masks")!,
  { userId: "user-wei", name: "Wei Zhang", note: null, createdAt: "2026-08-14T04:00:00Z" },
];

function refusalsOn(tenderItemId: string): NoSupplierFound[] {
  return refusals.get(tenderItemId) ?? [];
}

/**
 * The Tender's Items as one Assignee meets them on the reduced detail screen: their own
 * Quotes, their own refusal, and nothing of anybody else's — the shape `loadTenderScreen`
 * hands that screen, built the way it builds it.
 *
 * It is also the three states an Item is in there, each carrying the string on it nobody
 * chose the width of. For Nok: one Item with two Quotes on it — a supplier's full
 * registered name beside a price and a photo count — one given up on with a note they
 * typed, and one untouched. The refusal note is the only free text on the screen, and the
 * supplier names beside it are the only other strings the client and the supplier chose
 * the length of.
 */
function yourSourcing(callerId: string): SourcingItem[] {
  return items.map((item) => ({
    id: item.id,
    productName: item.productName,
    quantity: item.quantity,
    unit: item.unit,
    yourQuotes: yourQuotes(quotesOn(item.id), callerId),
    yourNoSupplierFound:
      refusalsOn(item.id).find((refusal) => refusal.userId === callerId) ?? null,
  }));
}

/**
 * The Tender's Items as the **comparison working sheet** reads them — the Owner's half of
 * the detail screen (ADR-0020), and the only place in the app a money direction hue is
 * drawn at all.
 *
 * Built from the same `items` and the same Quotes as everything else here, through
 * {@link sheetItem}, so the sheet and the panels cannot come to disagree about
 * what the client asked for or what anybody quoted. What is stated below is only the four
 * facts a `SheetItem` carries that a `TenderItem` does not: whether the Item is decided,
 * and the two prices with the confirmation between them.
 *
 * **Between them the four Items draw every surface this screen can reach**, which is
 * what makes them worth composing rather than listing:
 *
 * - **The gloves are undecided**, so the Item opens and the ranked quote table is drawn —
 *   the rank-1 chip in signal, the Alternative's flag tint and chip, the Stale Rate
 *   marking, and the photo and reference-image badges. That stale rate on the cheapest row
 *   is also what raises the `warn` banner: a 2.4% lead frozen a week apart is a lead the
 *   sheet declines to trust. The landed cost is Confirmed and the selling price is above
 *   it, so the Margin is a **gain** — green in `en`, and red in `zh-Hans` (ADR-0023).
 * - **The masks are decided**, on the Quote whose supplier is the unbroken run — which is
 *   what puts a 44-character token with nowhere to break in the narrowest column on the
 *   screen. Their landed cost is Unconfirmed, so the Margin is drawn **provisional** in
 *   flag ink rather than in a direction (ADR-0014), and Nok's refusal puts the second
 *   sourcing chip beside the first.
 * - **The syringes are undecided and unrankable** — the Owner quoted them by the box
 *   against an Item the client buys by the piece — so they carry the `stop` banner, the
 *   one surface in the app drawn in `--destructive` over its own wash. Sold under what
 *   they cost, so the Margin is a **loss**, and therefore the other hue of the pair on the
 *   same screen as the gain.
 * - **Every offer on the pads is ruled out**, so that Item has no quote table at all: the
 *   `all_ruled_out` banner, five prices in grey under it, and empty pricing fields — which is the
 *   only place in this record the pricing half is drawn with nothing typed into it, and
 *   the honest state for an Item with no offer left to cost. It is also the Item that does
 *   **not** fold despite having no decision to make on it, which is the rule ADR-0032
 *   states and the reason it is worth photographing: an Owner scrolling past sees the one
 *   Item that needs going back to an Assignee.
 *
 * A screen with one Margin on it would photograph as a screen with one hue on it, and the
 * risk #129 leaves open — a gain and a passed deadline both red in `zh-Hans` — can only be
 * judged where both directions are on screen at once.
 */
const sheetItems: SheetItem[] = [
  sheetItem(items[0], {
    selectedQuoteId: null,
    landedCostPerUnit: 2.08,
    landedCostConfirmedAt: "2026-08-14T04:00:00Z",
    sellingPricePerUnit: 2.6,
  }),
  sheetItem(items[1], {
    selectedQuoteId: "q2a",
    landedCostPerUnit: 316.2,
    // Nothing added for shipping, duty or handling yet (ADR-0014), which is what makes
    // the Margin beside it provisional rather than a direction.
    landedCostConfirmedAt: null,
    sellingPricePerUnit: 372,
  }),
  sheetItem(items[2], {
    // Two numbers somebody typed while deciding, on an Item nothing has been chosen on:
    // the Margin is what they are moving the selling price to find, and it recomputes as
    // they type. Unrankable is not the same as unpriceable.
    selectedQuoteId: null,
    landedCostPerUnit: 5.82,
    landedCostConfirmedAt: "2026-08-14T05:00:00Z",
    sellingPricePerUnit: 5.4,
  }),
  sheetItem(items[3], {
    // Nothing, and every field of it deliberately: a landed cost is built from an offer,
    // and there is no offer left standing to build one from. Typing a figure here would
    // be the Owner costing a Quote they have ruled out.
    selectedQuoteId: null,
    landedCostPerUnit: null,
    landedCostConfirmedAt: null,
    sellingPricePerUnit: null,
  }),
];

/** Shut, as the page draws it. */
const priceSheet: PriceSheetSummary = {
  priced: 3,
  total: 4,
  leftOut: 0,
  alternatives: [],
  mark: "a-mark",
};

/**
 * One Item as the sheet reads it: the Item, its Quotes, and the pricing stated beside it.
 *
 * The Quotes and the sourcing record are **derived rather than repeated** — `quotesOn` and
 * `refusalsOn` are the same two functions every other fixture in this file asks — so a
 * Quote added above appears on the sheet without anybody remembering to add it twice, and
 * a count here cannot drift from the rows it is counting.
 */
function sheetItem(
  item: TenderItem,
  pricing: Pick<
    SheetItem,
    | "selectedQuoteId"
    | "landedCostPerUnit"
    | "landedCostConfirmedAt"
    | "sellingPricePerUnit"
  >,
): SheetItem {
  const quotes = quotesOn(item.id);

  return {
    id: item.id,
    productName: item.productName,
    description: item.description,
    quantity: item.quantity,
    unit: item.unit,
    quotes,
    sourcing: { quoteCount: quotes.length, noSupplierFound: refusalsOn(item.id) },
    ...pricing,
  };
}

/** One Item still to decide and one decided, in a unit and by a name with nowhere to break. */
const unbrokenSheetItems: SheetItem[] = items.slice(0, 2).map((item, index) => {
  const quotes = quotesOn(item.id).map((quote) => ({
    ...quote,
    quotedUnit: unbrokenProduct,
    sourcedByName: unbrokenMembers[1].name,
  }));

  return {
    ...sheetItem(item, {
      selectedQuoteId: index === 0 ? null : quotes[0].id,
      landedCostPerUnit: null,
      landedCostConfirmedAt: null,
      sellingPricePerUnit: null,
    }),
    productName: unbrokenName(index),
    unit: unbrokenProduct,
    quotes,
  };
});

/** Two of them that differ only at the end. */
const quotationView: QuotationView = {
  tender: {
    id: "a-tender",
    reference: "T-1012",
    clientName: "Laem Chabang Packaging",
    title: "Carton sealer spare parts",
    currency: "THB",
  },
  quotation: {
    id: "a-quotation",
    number: "QT202701050001",
    version: 1,
    sentOn: null,
    replacedBy: null,
  },
  date: "2027-01-05",
  vatRate: 700,
  terms: {
    discount: "920.00",
    goodUntil: "2027-02-04",
    note: "ราคารวมค่าจัดส่งแล้ว\nชำระเงินภายใน 30 วันหลังส่งสินค้า",
    vat: "before",
  },
  noteIsTheLast: true,
  isTypedForAnother: true,
  noteOfAnother: { clientName: unbrokenProduct, note: "Delivered" },
  says: {
    seller: "Mali Chen",
    client: {
      name: "Laem Chabang Packaging Co., Ltd.",
      address: "99/1 Sample Road, Bangkok 10000",
      taxNumber: "0-0000-00000-00-0",
      branch: "",
    },
    company: {
      nameTh: "บริษัท ตัวอย่างการค้า จำกัด",
      nameEn: "Sample Trading Co., Ltd.",
      addressTh: "99/2 ถนนตัวอย่าง กรุงเทพมหานคร 10000",
      addressEn: "99/2 Sample Road, Bangkok 10000",
      taxNumber: "0-0000-00000-00-0",
      branch: "สำนักงานใหญ่",
    },
    lines: [
      {
        name: "Cutting blade, 120 mm",
        offeredInstead: null,
        quantity: 20,
        unit: "piece",
        unitPrice: 260,
      },
      {
        name: "Rubber drive belt, 50 mm",
        offeredInstead: null,
        quantity: 12,
        unit: "piece",
        unitPrice: 560,
      },
      {
        name: "Pressure roller, 40 mm",
        offeredInstead: "Pressure roller, 42 mm",
        quantity: 8,
        unit: "piece",
        unitPrice: 1050,
      },
      {
        name: "Tape head spring set",
        offeredInstead: null,
        quantity: 30,
        unit: "set",
        unitPrice: 140,
      },
      {
        name: "Gear motor, 90 W, 220 V",
        offeredInstead: null,
        quantity: 2,
        unit: "piece",
        unitPrice: 5200,
      },
    ],
  },
  leftOff: ["Photo sensor, M18"],
  mark: "a-mark",
  pictures: {
    logo: null,
    signature: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
    stamp: null,
  },
  client: { id: "a-client", version: 1 },
  signMark: "a-signature",
  isLogoMissing: false,
  isSignatureOrStampMissing: false,
  mayStamp: true,
  draft: null,
  others: [],
};

const sentQuotationView: QuotationView = {
  ...quotationView,
  tender: {
    ...quotationView.tender,
    clientName: unbrokenProduct,
    currency: "USD",
  },
  quotation: {
    id: "a-quotation",
    number: "QT202701050002",
    version: 1,
    sentOn: "2027-01-05",
    replacedBy: null,
  },
  terms: { ...quotationView.terms, vat: "none" },
  noteIsTheLast: false,
  isTypedForAnother: false,
  noteOfAnother: null,
  says: {
    ...quotationView.says,
    client: { ...quotationView.says.client, name: unbrokenProduct },
    lines: [
      {
        name: unbrokenProduct,
        offeredInstead: unbrokenProduct,
        quantity: 1234567.5,
        unit: "piece",
        unitPrice: 1050.1234,
      },
    ],
  },
  leftOff: [],
  others: [
    {
      id: "another",
      number: "QT202701050001",
      sentOn: "2027-01-04",
      isReplaced: true,
    },
  ],
};

const orderView: OrderView = {
  tender: { id: "a-tender", reference: "T-1012" },
  clientNames: ["Laem Chabang Packaging"],
  order: { id: "an-order", number: "PO202701120001", version: 1, sentOn: null },
  supplierName: "Thana Tools",
  supplier: {
    id: "a-supplier",
    name: "Thana Tools",
    legalName: "Thana Tools Co., Ltd.",
    address: "99/2 Sample Road, Bangkok 10000",
    taxNumber: "0-0000-00000-00-0",
    branch: "",
    contactPerson: "Somchai Sample",
    phone: "02 000 0000",
    lineId: "@sample-somchai",
    wechatId: "",
    email: "sales@example.test",
    version: 1,
  },
  date: "2027-01-12",
  currency: "THB",
  vatRate: 700,
  terms: {
    deliverBy: "2027-01-22",
    supplierReference: "TT-0000",
    note: "ชำระเงินภายใน 30 วันหลังส่งสินค้า\nกรุณาลงนามและส่งใบสั่งซื้อนี้กลับเพื่อยืนยัน",
    deliveryPlace: "Sample Trading head office",
    vat: "before",
  },
  says: {
    buyer: "Mali Chen",
    supplier: {
      name: "Thana Tools Co., Ltd.",
      address: "99/2 Sample Road, Bangkok 10000",
      taxNumber: "0-0000-00000-00-0",
      branch: "",
    },
    company: quotationView.says.company,
  },
  lines: [
    {
      itemId: "one",
      name: "Cutting blade, 120 mm",
      unit: "piece",
      asked: null,
      offered: 185,
      quantity: 20,
      unitPrice: 185,
    },
    {
      itemId: "two",
      name: "Tape head spring set",
      unit: "set",
      asked: null,
      offered: 95,
      quantity: 30,
      unitPrice: 92,
    },
  ],
  stands: true,
  mark: "a-mark",
  source: "",
  pictures: quotationView.pictures,
  signMark: "a-signature",
  isLogoMissing: false,
  isSignatureOrStampMissing: false,
  mayStamp: true,
};

const sentOrderView: OrderView = {
  ...orderView,
  order: { id: "an-order", number: "PO202701120002", version: 2, sentOn: "2027-01-12" },
  supplierName: unbrokenProduct,
  supplier: null,
  currency: "CNY",
  terms: { ...orderView.terms, vat: "none", supplierReference: unbrokenProduct },
  says: { ...orderView.says, supplier: { ...orderView.says.supplier, name: unbrokenProduct } },
  lines: [
    {
      itemId: "one",
      name: unbrokenProduct,
      unit: "piece",
      asked: null,
      offered: 1050.1234,
      quantity: 1234567.5,
      unitPrice: 1049.5,
    },
  ],
};

/** In Thai in both, as its page draws it. */
const inThai = (body: React.ReactNode) =>
  ({ measure: null, flush: true, at: "accounting", body: <InThai orgId="an-org">{body}</InThai> }) as const;

const invoiceStart: InvoiceStart = {
  open: [
    {
      id: "a-po", number: "8800001234", client: "Laem Chabang Packaging Co., Ltd.",
      hasDraft: true, invoiced: "32720.00", left: "65200.00",
    },
    {
      id: "another-po", number: unbrokenProduct, client: unbrokenProduct,
      hasDraft: false, invoiced: "0.00", left: "1234567890.50",
    },
  ],
  latest: [
    {
      id: "an-invoice", number: "INV-2701007", client: "Laem Chabang Packaging Co., Ltd.",
      poNumber: "8800001234", invoicedOn: "2027-01-08", amount: "32720.00",
    },
    {
      id: "another", number: unbrokenProduct, client: unbrokenProduct,
      poNumber: unbrokenProduct, invoicedOn: "2027-01-05", amount: "1234567890.50",
    },
  ],
};

const packaging = {
  id: "packaging", name: "Laem Chabang Packaging Co., Ltd.",
  address: "99/1 ถนนตัวอย่าง เขตตัวอย่าง กรุงเทพมหานคร 10000", taxNumber: "0-0000-00000-00-0",
  branch: "สำนักงานใหญ่", isVatRegistered: true, paymentDays: 30, version: 1,
};
const poLineOf = (
  label: string, poName: string, nameTh: string, quantity: string, unit: string, unitPrice: string,
) => ({ id: null, label, poName, nameTh, nameEn: "", quantity, unit, unitPrice });

const typedPoView: PoFormView = {
  po: null,
  clients: [{ ...packaging, id: "lamps", name: "Siam Lamp Works Co., Ltd.", branch: "" }],
  begun: {
    clientId: "lamps", number: "SL-2701-003", orderedOn: "2027-01-11", vat: "7", fileId: null,
    lines: [
      poLineOf("", "", "หลอดไฟ LED 18 วัตต์", "40", "หลอด", "95.00"),
      poLineOf("", "", "ขั้วหลอดไฟ E27", "40", "อัน", "22.00"),
      poLineOf("", "", "สายไฟ 2 x 1.5 ตร.มม.", "100", "เมตร", "18.00"),
      poLineOf("", "", "", "", "", ""),
    ],
    total: "",
  },
  isRead: false,
  knownNames: {},
  unread: null,
  fileAddress: null,
  heldAs: "typed",
};

const readPoView: PoFormView = {
  ...typedPoView,
  clients: [packaging],
  begun: {
    clientId: "packaging", number: "8800001234", orderedOn: "2027-01-05", vat: "7", fileId: "a-file",
    lines: [
      poLineOf("10", "切割片_Φ120mm_厚1.2mm", "ใบตัด 120 มม. หนา 1.2 มม.", "200", "ชิ้น", "260"),
      poLineOf("20", "橡胶传动带_宽50mm", "สายพานยาง กว้าง 50 มม.", "12", "เส้น", "560"),
      poLineOf("30", "压力辊_Φ42mm_包胶", "", "8", "ชิ้น", "1050"),
      poLineOf("40", "光电传感器_M18_24V", "", "30", "ตัว", "680"),
      poLineOf("50", "减速电机_90W_220V", "มอเตอร์เกียร์ 90 วัตต์ 220 โวลต์", "2", "เครื่อง", "5200"),
    ],
    total: "",
  },
  isRead: true,
  knownNames: {
    "切割片_Φ120mm_厚1.2mm": "ใบตัด 120 มม. หนา 1.2 มม.",
    "橡胶传动带_宽50mm": "สายพานยาง กว้าง 50 มม.",
    "减速电机_90W_220V": "มอเตอร์เกียร์ 90 วัตต์ 220 โวลต์",
  },
  fileAddress: "about:blank",
  heldAs: "read",
};

const wrongPoView: PoFormView = {
  ...readPoView,
  begun: {
    ...readPoView.begun,
    lines: [
      ...readPoView.begun.lines.slice(0, 4),
      poLineOf("50", unbrokenProduct, unbrokenProduct, "1234567.5", unbrokenProduct, "105000.1234"),
    ],
    total: "104,774.40",
  },
  heldAs: "wrong",
};

const invoiceSays = {
  poNumber: "8800001234",
  vatRate: 700,
  client: packaging,
  company: quotationView.says.company,
  bankTh: "ธนาคารตัวอย่าง 000-0-00000-0",
  bankEn: "Sample Bank 000-0-00000-0",
};
const invoiceTerms = {
  invoicedOn: "2027-01-12", dueOn: "2027-02-11", language: "th", withPoNames: true,
} as const;
const deliveredNow = ([[100, 60], [12, 0], [0, 8], [0, 20], [0, 0]] as const).map(
  ([invoiced, quantity], index) => {
    const { quantity: ordered, unitPrice, ...line } = readPoView.begun.lines[index];

    return {
      ...line, id: `line-${index}`, place: index + 1, ordered: Number(ordered), invoiced, quantity,
      unitPrice: Number(unitPrice),
      nameTh: line.nameTh || (index === 2 ? "ลูกกลิ้งกด 42 มม. หุ้มยาง" : "เซนเซอร์แสง M18 24 โวลต์"),
    };
  },
);

const deliveryView: DeliveryView = {
  po: { id: "a-po", hasFile: true },
  today: "2027-01-12",
  says: invoiceSays,
  lines: deliveredNow,
  draft: { id: "a-draft", version: 1 },
  terms: invoiceTerms,
  typedNumber: null,
  offeredNumber: "INV-2701008",
  paymentDays: 30,
  client: packaging,
  issued: [{ id: "an-invoice", number: "INV-2701007", invoicedOn: "2027-01-08" }],
  mark: "a-mark",
  isAdmin: true,
  pictures: { logo: null, signature: null, stamp: null },
};

const issuedView: IssuedView = {
  id: "an-invoice",
  number: "INV-2701008",
  poId: "a-po",
  version: 2,
  issuedOn: "2027-01-12",
  says: { ...invoiceSays, client: { ...packaging, name: unbrokenProduct } },
  lines: deliveredNow.map((line) => ({ ...line, poName: unbrokenProduct })),
  terms: invoiceTerms,
  maySign: true,
  pictures: quotationView.pictures,
  signMark: "a-signature",
  isLogoMissing: false,
  isSignatureOrStampMissing: false,
};

const openInvoice = (
  number: string,
  dueOn: string,
  left: Money,
  rest: Partial<OpenInvoice> = {},
): OpenInvoice => ({
  id: number,
  isImported: false,
  number,
  clientId: "packaging",
  client: packaging.name,
  invoicedOn: "2026-12-07",
  dueOn,
  vatRate: 700,
  beforeVat: "25000.00",
  total: left,
  left,
  ...rest,
});
const moneyInView: MoneyInView = {
  today: "2027-01-12",
  open: [
    openInvoice("INV-2612021", "2027-01-06", "26750.00"),
    openInvoice(unbrokenProduct, "2027-01-08", "9999999999.99", {
      isImported: true,
      client: unbrokenProduct,
      total: "99999999999.99",
    }),
    openInvoice("INV-2612024", "2027-01-13", "84530.00"),
    openInvoice("INV-2701007", "2027-02-07", "64200.00"),
  ],
};

const waitingFile = (name: string, state: WaitingFile["state"], rest: Partial<WaitingFile> = {}): WaitingFile => ({
  id: name, name, kind: "pdf", supplier: "", total: "", state, sameAs: null, ...rest,
});
const openBill = (number: string, supplier: string, left: string, rest: Partial<OpenBill> = {}): OpenBill => ({
  id: number, version: 1, number, supplierId: supplier, supplier, billedOn: "2027-01-04", dueOn: "2027-02-03", hasTaxInvoice: true,
  left, withheld: "0.00", ...rest,
});
const moneyOutView: MoneyOutView = {
  today: "2027-01-12",
  files: [
    waitingFile("RB-2701-0091.pdf", "whole", { supplier: "Rayong Bolts", total: "6912.20" }),
    waitingFile("bill january.pdf", "part", { supplier: "Rayong Bolts", total: "1570.00" }),
    waitingFile("IMG_0042.jpg", "photo", { kind: "jpg" }),
    waitingFile("statement.pdf", "locked"),
    waitingFile("RB-2701-0091 (1).pdf", "same", { supplier: "Rayong Bolts", total: "6912.20", sameAs: "a-bill" }),
    waitingFile(`${unbrokenProduct}.xlsx`, "missing", { kind: "xlsx", supplier: unbrokenProduct, total: "9999999999.99" }),
  ],
  bills: [
    openBill("CC-7701", "Chonburi Carriers", "4280.00", { withheld: "120.00", dueOn: "2027-01-06" }),
    openBill("RB-2612/0088", "Rayong Bolts", "21400.00", { dueOn: "2027-01-15" }),
    openBill("DN-118", "Eastern Fixings", "1070.00", { dueOn: null, hasTaxInvoice: false }),
    openBill(unbrokenProduct, unbrokenProduct, "9999999999.99", { withheld: "999999999.99" }),
  ],
};

const monthView: MonthView = {
  month: "2027-01-01",
  thisMonth: "2027-02-01",
  months: ["2027-02-01", "2027-01-01", "2026-12-01"],
  papers: drawnPapers,
  mark: "a-mark",
  sent: [],
  changes: [],
  isMissingOtherwise: false,
  drafts: [],
  filesWaiting: 0,
  ahead: [],
  request: "a-request",
};
const wholeMonthView: MonthView = {
  ...monthView,
  papers: {
    ...drawnPapers,
    purchases: drawnPapers.purchases.filter(({ state }) => state === "counted"),
    missing: drawnPapers.missing.map((gap) => ({ ...gap, why: "พิมพ์เสีย ไม่ได้ใช้เลขนี้" })),
  },
};
const emptyMonthView: MonthView = {
  ...monthView,
  papers: { sales: [], purchases: [], moneyIn: [], moneyOut: [], held: [], missing: [] },
};
const sentMonthView: MonthView = {
  ...wholeMonthView,
  sent: [
    { id: "again", on: "2027-02-09", at: "16:20", by: "Mali Chen" },
    { id: "first", on: "2027-02-03", at: "09:05", by: unbrokenProduct },
  ],
  isMissingOtherwise: true,
  changes: [
    { list: "sales", id: "sale-3", numbers: ["INV-2701008"], party: "Laem Chabang Packaging Co., Ltd.", hasPage: true, is: "new" },
    { list: "sales", id: "sale-old", numbers: ["INV-2701001"], party: "Siam Lamp Works Co., Ltd.", hasPage: false, is: "cancelled" },
    { list: "purchases", id: "bill-5", numbers: ["BB-2701-019"], party: "Bangna Belts", hasPage: true, is: "moved", to: "2027-02-01", differs: [{ part: "total", was: "5392.80", is: "5932.80" }] },
    {
      list: "purchases", id: "bill-4", numbers: [unbrokenProduct], party: unbrokenProduct, hasPage: true, is: "changed",
      differs: [
        { part: "day", was: "2027-01-18", is: "2027-01-19" },
        { part: "total", was: "99999999999.99", is: "99999999999.98" },
        {
          part: "use", was: { state: "apart", why: "no_tax_invoice", usedIn: null },
          is: { state: "counted", why: null, usedIn: "2027-01-01" },
        },
        { part: "files" },
      ],
    },
  ],
  drafts: [{ poId: "a-po", day: "2027-01-30", party: "Siam Lamp Works Co., Ltd." }],
  filesWaiting: 2,
};
// With every kind of paper that does not count, and with names and sums wider than any real one.
const fullMonthView: MonthView = {
  ...monthView,
  papers: {
    ...drawnPapers,
    sales: [
      ...drawnPapers.sales,
      { ...drawnPapers.sales[0]!, id: "sale-old", isImported: true, number: "INV-2701009" },
      { ...drawnPapers.sales[0]!, id: "sale-off", number: "INV-2701010", state: "cancelled" },
      {
        ...drawnPapers.sales[0]!, id: "sale-wide", number: unbrokenProduct, party: unbrokenProduct,
        beforeVat: "99999999999.99", vat: "9999999999.99", total: "99999999999.99",
      },
    ],
    purchases: [
      ...drawnPapers.purchases,
      { ...drawnPapers.purchases[0]!, id: "bill-later", number: "RC-0128", billNumber: "RC-0128", state: "apart", why: "used_elsewhere", usedIn: "2027-03-01" },
      { ...drawnPapers.purchases[0]!, id: "bill-late", number: "TX-0009", beforeVat: "4500.00", total: "4780.00", files: [] },
      { ...drawnPapers.purchases[0]!, id: "bill-off", number: "RC-0129", billNumber: "RC-0129", state: "cancelled" },
      {
        ...drawnPapers.purchases[0]!, id: "bill-wide", number: unbrokenProduct, billNumber: unbrokenProduct, party: unbrokenProduct,
        beforeVat: "99999999999.99", vatBase: "99999999999.99", vat: "9999999999.99", total: "99999999999.99",
      },
    ],
    missing: [
      ...drawnPapers.missing,
      { series: "sc-", first: 2, last: 4, from: "SC-002", to: "SC-004", why: unbrokenProduct },
    ],
  },
};

const readBillView: BillFormView = {
  bill: null,
  // With no address, because a picture of it would have to be fetched.
  files: [{ id: "a-file", name: "RB-2701-0091.pdf", kind: "pdf", address: null }],
  read: {
    from: "etax",
    number: "RB-2701-0091",
    billedOn: "2027-01-19",
    dueOn: "2027-02-18",
    sellerName: "Rayong Bolts",
    sellerTaxNumber: "0000000000019",
    sellerBranch: "00000",
    knownTaxNumber: "",
    buyerName: "Sample Trading",
    buyerTaxNumber: "0000000000001",
    beforeVat: "6460.00",
    vatBase: "6460.00",
    vat: "452.20",
    total: "6912.20",
    taxInvoice: "full",
    orderNumber: "PO-2700004",
  },
  unread: null,
  offered: null,
  begun: {
    ...blankBill,
    supplierId: "rayong-bolts",
    branch: "00000",
    number: "RB-2701-0091",
    billedOn: "2027-01-19",
    dueOn: "2027-02-18",
    beforeVat: "6460.00",
    vat: "452.20",
    total: "6912.20",
    buyerName: "Sample Trading",
    buyerTaxNumber: "0000000000001",
    taxInvoice: "full",
    orderId: "an-order",
  },
  suppliers: [
    { id: "rayong-bolts", name: "Rayong Bolts", legalName: "Rayong Bolts Co., Ltd.", taxNumber: "0000000000019", branch: "00000" },
    { id: "unbroken", name: unbrokenProduct, legalName: unbrokenProduct, taxNumber: "", branch: "" },
  ],
  orders: [{ id: "an-order", number: "PO-2700004", orderedOn: "2027-01-12", total: "6912.20" }],
  company: { names: ["Sample Trading"], taxNumber: "0000000000001" },
  rates: [
    { kind: "vat", startsOn: "1992-01-01", rate: 700 },
    { kind: "withheld_transport", startsOn: "2000-01-01", rate: 100 },
    { kind: "withheld_service", startsOn: "2000-01-01", rate: 300 },
    { kind: "withheld_rent", startsOn: "2000-01-01", rate: 500 },
  ],
  today: "2027-01-20",
  request: "a-request",
  heldAs: "a bill, read",
};
/** Made out to somebody else, for more than was ordered, from nobody that is known. */
const wrongBillView: BillFormView = {
  ...readBillView,
  read: {
    ...readBillView.read!,
    sellerName: unbrokenProduct,
    sellerTaxNumber: "0000000000108",
    dueOn: "",
  },
  begun: {
    ...readBillView.begun,
    supplierId: "unbroken",
    dueOn: "",
    vat: "450.00",
    total: "6910.00",
    buyerName: unbrokenProduct,
    buyerTaxNumber: "0000000000108",
    kind: "service",
  },
  orders: [{ ...readBillView.orders[0], total: "9999999999.99" }],
  heldAs: "a bill, wrong",
};
/** Words on a page, with a supplier in it who may have sold or bought. */
const offeredBillView: BillFormView = {
  ...readBillView,
  read: {
    ...readBillView.read!,
    from: "text",
    number: "",
    billedOn: "",
    dueOn: "",
    sellerName: "",
    sellerTaxNumber: "",
    sellerBranch: "",
    knownTaxNumber: "0000000000108",
    buyerName: "",
    buyerTaxNumber: "",
    beforeVat: "",
    vatBase: "",
    vat: "",
    total: "",
    taxInvoice: "",
  },
  offered: { supplierId: "unbroken", orderId: "an-order" },
  begun: blankBill,
  heldAs: "a bill, offered",
};
const lockedBillView: BillFormView = {
  ...readBillView,
  files: [{ id: "a-file", name: "statement.pdf", kind: "pdf", address: "about:blank" }],
  read: null,
  unread: "locked",
  begun: blankBill,
  orders: [],
  heldAs: "a bill, locked",
};
const typedBillView: BillFormView = {
  ...lockedBillView,
  files: [],
  unread: null,
  heldAs: "a bill, typed",
};
const savedBillView: BillFormView = {
  ...readBillView,
  read: null,
  bill: {
    id: "a-bill",
    version: 2,
    number: "RB-2701-0091",
    supplier: "Rayong Bolts",
    orderNumber: "PO-2700004",
    cancelled: null,
    toPay: "6912.20",
    payments: [{ id: "an-undone-payment", paidOn: "2027-01-19", amount: "6912.20", isUndone: true }],
  },
  heldAs: "a bill, saved",
};
const partPaidBillView: BillFormView = {
  ...savedBillView,
  begun: { ...savedBillView.begun, kind: "service", rate: "300", claims: true },
  bill: {
    ...savedBillView.bill!,
    toPay: "3718.40",
    payments: [
      { id: "a-payment", paidOn: "2027-01-20", amount: "3000.00", isUndone: false },
      ...savedBillView.bill!.payments,
    ],
  },
  heldAs: "a bill, paid in part",
};
const cancelledBillView: BillFormView = {
  ...savedBillView,
  begun: { ...savedBillView.begun, taxInvoice: "none", vat: "", vatBase: null, note: unbrokenProduct },
  bill: {
    ...savedBillView.bill!,
    number: unbrokenProduct,
    cancelled: { on: "2027-01-20", why: unbrokenProduct },
    toPay: null,
    payments: [],
  },
  heldAs: "a bill, cancelled",
};

/** Paid, and its tax invoice came after that. */
const lateView: BillFormView = {
  ...partPaidBillView,
  // It does not say the buyer, so no month is chosen for its VAT.
  begun: { ...partPaidBillView.begun, taxInvoice: "none", claims: null, buyerName: "" },
  heldAs: "a bill, its tax invoice later",
};

const payView: BillPaymentFormView = {
  supplier: { id: "rayong-bolts", name: "Rayong Bolts" },
  today: "2027-01-20",
  open: [
    { ...openBill("RB-2612/0088", "Rayong Bolts", "21400.00", { dueOn: "2027-01-15" }), paidBefore: [] },
    { ...openBill("RB-2701-0091", "Rayong Bolts", "6912.20", { withheld: "193.80" }), paidBefore: [] },
  ],
  chosen: null,
  request: "a-request",
  heldAs: "a bill payment",
};
payView.chosen = payView.open[1].id;

/** With numbers that have nowhere to break, and one that looks like a bill that was paid. */
const payCopyView: BillPaymentFormView = {
  ...payView,
  supplier: { id: "unbroken", name: unbrokenProduct },
  open: [
    {
      ...openBill(unbrokenProduct, unbrokenProduct, "9999999999.99", { withheld: "999999999.99", hasTaxInvoice: false }),
      paidBefore: [
        { id: "another-bill", number: unbrokenProduct, paymentId: "a-payment", paidOn: "2027-01-10" },
        { id: "a-third-bill", number: "RB-2612/0088", paymentId: "another-payment", paidOn: "2027-01-09" },
      ],
    },
  ],
  heldAs: "a bill payment, twice",
};
payCopyView.chosen = payCopyView.open[0].id;

const aBillPayment: BillPayment = {
  id: "a-bill-payment",
  supplier: "Rayong Bolts",
  paidOn: "2027-01-20",
  amount: "28118.40",
  withheld: "193.80",
  undone: null,
  lines: [
    { id: "a-bill", number: "RB-2612/0088", money: "21400.00", withheld: "0.00" },
    { id: "another-bill", number: "RB-2701-0091", money: "6718.40", withheld: "193.80" },
  ],
  files: [{ id: "a-slip", kind: "slip" }],
};
const undoneBillPayment: BillPayment = {
  ...aBillPayment,
  id: "an-undone-bill-payment",
  supplier: unbrokenProduct,
  amount: "9999999999.99",
  undone: { on: "2027-01-21", why: unbrokenProduct },
  lines: [{ id: "a-bill", number: unbrokenProduct, money: "9999999999.99", withheld: "0.00" }],
};
const billsPaidView: BillsPaidView = {
  payments: [aBillPayment, undoneBillPayment],
  skipped: 50,
  next: 100,
};

const receiveView: PaymentFormView = {
  client: { ...packaging, id: "packaging" },
  company: quotationView.says.company,
  today: "2027-01-20",
  open: [
    openInvoice("INV-2612041", "2027-01-14", "26750.00"),
    openInvoice("INV-2701007", "2027-02-07", "42800.00", { beforeVat: "40000.00" }),
  ],
  chosen: "INV-2612041",
  rates: [
    { startsOn: "2000-01-01", rate: 100 },
    { startsOn: "2000-01-01", rate: 300 },
  ],
  offeredNumber: "RC-2700012",
  mark: "a-mark",
  isAdmin: true,
  pictures: { logo: null, signature: null, stamp: null },
  request: "a-request",
  heldAs: "a payment",
};
const receiveOldView: PaymentFormView = {
  ...receiveView,
  client: { ...receiveView.client, name: unbrokenProduct },
  open: [openInvoice(unbrokenProduct, "2026-12-14", "9999999999.99", { isImported: true })],
  chosen: unbrokenProduct,
  heldAs: "an old payment",
};
const aPayment: ReceivedPayment = {
  id: "a-payment",
  client: packaging.name,
  paidOn: "2027-01-20",
  amount: "67600.00",
  withheld: "1950.00",
  isImported: false,
  undone: null,
  receipt: { id: "a-receipt", number: "RC-2700012" },
  lines: [
    { number: "INV-2612041", amount: "26750.00" },
    { number: "INV-2701007", amount: "42800.00" },
  ],
  files: [
    { id: "a-slip", kind: "slip" },
    { id: "a-certificate", kind: "certificate" },
  ],
};
const undonePayment: ReceivedPayment = {
  ...aPayment,
  id: "an-undone-payment",
  client: unbrokenProduct,
  amount: "9999999999.99",
  undone: { on: "2027-01-21", why: unbrokenProduct },
  lines: [{ number: unbrokenProduct, amount: "9999999999.99" }],
};
const receivedView: ReceivedView = {
  payments: [
    aPayment,
    undonePayment,
    { ...aPayment, id: "an-old-payment", paidOn: null, isImported: true, receipt: null },
  ],
  skipped: 50,
  next: 100,
};
const paymentView: PaymentView = {
  payment: aPayment,
  receipt: {
    number: "RC-2700012",
    says: {
      receivedOn: "2027-01-20",
      amount: "69550.00",
      withheld: "1950.00",
      vat: { before: "65000.00", amount: "4550.00", rate: 700 },
      lines: [
        { number: "INV-2612041", invoicedOn: "2026-12-15", amount: "26750.00" },
        { number: "INV-2701007", invoicedOn: "2027-01-08", amount: "42800.00" },
      ],
      client: packaging,
      company: quotationView.says.company,
    },
    maySign: true,
    pictures: quotationView.pictures,
    signMark: "a-signature",
    isLogoMissing: false,
    isSignatureOrStampMissing: false,
  },
};

const importView: ImportView = {
  today: "2027-01-20",
  remembered: {},
  prefix: "INV-",
  batches: [
    {
      id: "a-list", fileName: "Sales 2026.xlsx", rowsIn: 43, importedOn: "2027-01-12",
      undone: null, canUndo: true,
    },
    {
      id: "a-used-list", fileName: unbrokenProduct, rowsIn: 12, importedOn: "2027-01-11",
      undone: null, canUndo: false,
    },
    {
      id: "an-undone-list", fileName: "Sales 2025.xls", rowsIn: 20, importedOn: "2027-01-10",
      undone: { on: "2027-01-11", why: unbrokenProduct }, canUndo: false,
    },
  ],
  clients: [{ ...packaging, id: "packaging" }],
};

/** A list with a row for each thing that can be in the way, and the file's own total under it. */
function oldListOnPage(invoicedOn = "Date"): OldListOnPage {
  const nobody = () => {};
  const grid = [
    [invoicedOn, "PO", "Invoice no.", "Customer", "Amount", "Paid", "Paid on", "Due date"],
    ["2026-08-07", "8800001801", "26080001", packaging.name, "13375", "13375", "2026-08-12", "2026-09-06"],
    ["2026-08-21", "8800001802", "INV-26080002", packaging.name, "15247.50", "15000", "", "2026-09-20"],
    ["2026-12-03", "8800001803", "INV-26120003", packaging.name, "28890", "", "", ""],
    [unbrokenProduct, unbrokenProduct, unbrokenProduct, unbrokenProduct, unbrokenProduct, "", "", ""],
    ["2026-12-04", "8800001804", "INV-26120004", packaging.name, "9999999999.99", "", "", ""],
    ["31/11/2026", "8800001805", "INV-26120005", packaging.name, "4280", "", "", ""],
    ["14/12/2569", "8800001806", "INV-26120006", packaging.name, "1070", "", "", ""],
    ["2026-12-15", "8800001807", "INV-26120007", "", "2140", "", "", ""],
    ["2026-12-16", "8800001808", "INV-26120008", packaging.name, "2140", "", "", ""],
    ["2026-12-16", "8800001809", "INV-26120008", packaging.name, "3210", "", "", ""],
    ["2026-12-17", "8800001810", "INV-26120010", packaging.name, "5350", "", "2026-12-20", ""],
    ["", "", "Total", "", "10000075702.49", "", "", ""],
  ];
  const sheet = oldSheet({ rows: grid.map((cells) => ({ cells })) }, {});
  const picked = {
    request: "a-request",
    file: 1,
    name: "Sales 2026.xlsx",
    sheet,
    matched: sheet.matched,
    prefix: null,
    withVat: true,
    fixes: {},
    saved: [],
    accepted: null,
  };
  const list = checkedList(sheet, { ...importView, ...picked, used: [] });

  return {
    picked,
    list,
    ready: list.rows.filter(({ state }) => state === "ready"),
    missing: neededColumns.filter((column) => sheet.matched[column] === null),
    problem: null,
    isReading: false,
    isChecking: false,
    isImporting: false,
    isHeld: false,
    added: null,
    refused: null,
    pick: async () => {},
    set: nobody,
    match: nobody,
    fix: nobody,
    bringIn: nobody,
  };
}

const undonePaymentView: PaymentView = {
  payment: undonePayment,
  receipt: { ...paymentView.receipt!, maySign: false },
};

function unbrokenName(index: number): string {
  return `${unbrokenProduct}-${index === 0 ? "LEFT" : "RIGHT"}`;
}

/**
 * Three photos on one of this reader's own Quotes, so the badge draws a count rather than
 * nothing — and none on the others, which is the map the loader really answers: a Quote
 * with no photos is absent from it rather than present and empty.
 */
const quotePhotos = new Map<string, QuotePhoto[]>([
  [
    "q1a",
    [1, 2, 3].map((n) => ({
      id: `p${n}`,
      url: "",
      uploadedAt: "2026-08-12T07:00:00Z",
      uploadedByName: "Nok Wattanapong",
    })),
  ],
]);

/** Two rows of My work that nothing but the end of the name tells apart, one of them late. */
const unbrokenWorkRows: MyWorkRow[] = myWorkRows.slice(0, 2).map((row, index) => ({
  ...row,
  productName: unbrokenName(index),
  clientName: unbrokenProduct,
}));

/** The client's own pictures for one Item, as both loaders hand them over. */
function imagesOn(tenderItemId: string): ReferenceImage[] {
  return referenceImages.filter((image) => image.tenderItemId === tenderItemId);
}

/** What the client sent, placed on the Item it is of. */
const referenceImages: ReferenceImage[] = [
  {
    id: "ref-1",
    tenderItemId: "item-gloves",
    url: "",
    uploadedAt: "2026-08-02T03:00:00Z",
    uploadedByName: "Somchai Prasertkul",
  },
];

const unbrokenQuotedItem: QuotedItemFacts = {
  ...quotedItem(),
  clientName: unbrokenProduct,
  productName: unbrokenName(0),
  unit: unbrokenProduct,
  materialCode: unbrokenProduct,
};

const ownersView: Extract<RequestView, { screen: "comparison" }> = {
  screen: "comparison",
  quotation: { number: "QT202701050001", sentAt: null },
  orders: null,
  asks: [],
  tender,
  members,
  timezone: "Asia/Bangkok",
  // One of them linked to nothing yet, which the Details band says without being opened.
  referenceImages: [...referenceImages, { ...referenceImages[0], id: "ref-2", tenderItemId: null }],
  pictureAllowance: null,
  files: ownerFiles,
  // The paid shape: the money is what makes this the densest screen in the app, and a fixture
  // without it would measure a shorter page than any Owner on a plan with it ever sees.
  moneyLayer: true,
  sheet: { reportingCurrency: "THB", items: sheetItems, photos: quotePhotos },
  priceSheet,
  groupMark: "a-group",
};

/** The same Items before any price, with one colleague on the first of them alone. */
const unaskedView = beforeAnyPrice((index) => (index === 0 ? members.slice(0, 2) : []));

/** The reader and one other under the longest names, on the first Item alone and so on "1 of 4". */
const fifteen: Member[] = [
  { id: "user-somchai", name: unbrokenMembers[1].name },
  { id: "user-nok", name: "ณัฐวุฒิพงศ์พิพัฒน์ศรีสุวรรณเกษตรสมบูรณ์รุ่งเรืองกิจ" },
  ...Array.from({ length: 13 }, (_, index) => ({
    id: `user-more-${index}`,
    name: `Colleague number ${index + 1}`,
  })),
];

/** And with everybody on all of them. */
const allAskedView = beforeAnyPrice(() => members);

function beforeAnyPrice(
  assignees: (index: number) => typeof members,
): Extract<RequestView, { screen: "comparison" }> {
  return {
    ...ownersView,
    tender: {
      ...tender,
      items: tender.items.map((item, index) => ({
        ...item,
        outcome: null,
        outcomeAt: null,
        assignees: assignees(index),
      })),
    },
    sheet: {
      ...ownersView.sheet,
      items: sheetItems.map((item) => ({
        ...item,
        quotes: [],
        selectedQuoteId: null,
        sourcing: { ...item.sourcing, quoteCount: 0, noSupplierFound: [] },
      })),
    },
  };
}

/** The same Items, each with the Owner on it and no price of theirs. */
const ownPricesOwedView: Extract<RequestView, { screen: "comparison" }> = {
  ...ownersView,
  tender: {
    ...tender,
    items: tender.items.map((item) => ({ ...item, assignees: members.slice(0, 2) })),
  },
  sheet: {
    ...ownersView.sheet,
    items: sheetItems.map((item) => ({
      ...item,
      quotes: item.quotes.map((quote) => ({
        ...quote,
        sourcedByUserId: members[1].id,
        sourcedByName: members[1].name,
      })),
      sourcing: { ...item.sourcing, noSupplierFound: [] },
    })),
  },
};

/** What the client wrote of an item, which the price sheet says as it was written. */
const askedFor = (index: number) => {
  const { description: specification, materialCode, clientRequestNumber } = tender.items[index];

  return { specification, materialCode, clientRequestNumber };
};

const readyItems = sheetItems.map((item) => {
  const quotes = item.quotes.map((quote) => ({
    ...quote,
    ruledOut: null,
    // The mask that is chosen is another one than was asked for.
    ...(quote.id === "q2a"
      ? {
          matchType: "alternative" as const,
          alternativeProductName: "Three-ply medical mask, earloop, Type IIR",
        }
      : {}),
  }));

  return {
    ...item,
    quotes,
    // One of them sold by the box and asked for by the piece.
    selectedQuoteId: item.id === "item-syringes" ? "q3b" : rankQuotes(item, quotes)[0].quote.id,
    landedCostPerUnit: item.landedCostPerUnit ?? 0.7,
    sellingPricePerUnit: item.sellingPricePerUnit ?? 0.9,
  };
});

/** The last Item is the one left out of the price sheet. */
const readyOutcome = (index: number) => (index === 3 ? ("cancelled" as const) : null);

/**
 * Every Item on offer with its cheapest chosen, a cost and a selling price: the sheet is to be
 * made, with an Item left out and an Alternative. It is counted from the Items themselves,
 * because a sheet that says something else than the page is not called ready. One with a price
 * missing is `price-sheet-step.layout.test.tsx`'s.
 */
const readyView: Extract<RequestView, { screen: "comparison" }> = {
  ...ownersView,
  tender: {
    ...tender,
    items: tender.items.map((item, index) =>
      readyOutcome(index) === null
        ? item
        : { ...item, outcome: readyOutcome(index), outcomeAt: "2026-08-14T02:00:00Z" },
    ),
  },
  sheet: { ...ownersView.sheet, items: readyItems },
  priceSheet: priceSheetSummary(
    tender.clientName,
    readyItems.map((item, index) => ({
      ...item,
      ...askedFor(index),
      outcome: readyOutcome(index),
      offeredInstead: offeredInstead(
        item.quotes.find(({ id }) => id === item.selectedQuoteId) ?? null,
      ),
    })),
  ),
};

function sheetExample(empty: boolean): typeof readyView {
  const items = readyItems.map((item, index) => ({
    ...item,
    sellingPricePerUnit: index === 1 ? null : 2075000,
    landedCostPerUnit: 2075001,
    landedCostConfirmedAt: index === 0 ? null : item.landedCostConfirmedAt,
  }));
  const outcome = (index: number) => empty ? "no_bid" as const : readyOutcome(index);
  return {
    ...readyView,
    tender: {
      ...tender,
      items: tender.items.map((item, i) => ({ ...item, outcome: outcome(i) })),
    },
    sheet: { ...readyView.sheet, items },
    priceSheet: priceSheetSummary(tender.clientName, items.map((item, i) => ({
      ...item,
      ...askedFor(i),
      outcome: outcome(i),
      offeredInstead: offeredInstead(item.quotes.find((q) => q.id === item.selectedQuoteId) ?? null),
    }))),
  };
}

const sentView: RequestView = {
  ...readyView,
  tender: {
    ...tender,
    submittedAt: "2026-08-18T03:00:00Z",
    items: tender.items.map((item, index) => ({
      ...item,
      outcome: ([null, "won", "lost", "cancelled"] as const)[index],
      outcomeAt: index === 0 ? null : "2026-08-19T02:00:00Z",
    })),
  },
};

/** The same client request, handed to one of the people finding prices for it. */
const colleaguesView: RequestView = {
  screen: "sourcing",
  asks: [],
  // Not on the last Item, which is the row with the button that adds them to it.
  tender: {
    ...tender,
    items: tender.items.map((item) =>
      item.id === "item-pads" ? { ...item, assignees: [itemAssignees[2]] } : item,
    ),
  },
  members,
  timezone: ownersView.timezone,
  referenceImages: ownersView.referenceImages,
  pictureAllowance: null,
  files: assigneeFiles,
  items: yourSourcing("user-nok").map((item) =>
    item.id === "item-pads" ? { ...item, yourQuotes: [] } : item,
  ),
  photos: quotePhotos,
};

/** The Owner's page with names and a unit that have nowhere to break, one Item decided. */
const unbrokenView: RequestView = {
  ...ownersView,
  members: [...unbrokenMembers, ...members],
  tender: {
    ...tender,
    ownerName: unbrokenMembers[1].name,
    items: tender.items.slice(0, 2).map((item, index) => ({
      ...item,
      productName: unbrokenName(index),
      unit: unbrokenProduct,
      assignees: unbrokenMembers.slice(0, 2),
    })),
  },
  sheet: { ...ownersView.sheet, items: unbrokenSheetItems },
};

const unbrokenSentView: RequestView = {
  ...unbrokenView,
  tender: {
    ...unbrokenView.tender,
    submittedAt: "2026-08-20T09:15:00Z",
    items: unbrokenView.tender.items.map((item, index) => ({
      ...item,
      outcome: ([null, "won"] as const)[index],
      outcomeAt: index === 0 ? null : "2026-08-25T09:15:00Z",
    })),
  },
};

const unbrokenColleaguesView: RequestView = {
  ...colleaguesView,
  members: unbrokenView.members,
  tender: unbrokenView.tender,
  items: colleaguesView.items.slice(0, 2).map((item, index) => ({
    ...item,
    productName: unbrokenName(index),
    unit: unbrokenProduct,
    yourQuotes: unbrokenSheetItems[index].quotes,
  })),
};

const unbrokenListed: ListedSupplier = {
  id: "unbroken",
  name: unbrokenName(1),
  sells: unbrokenName(2),
  contactPerson: unbrokenName(3),
  phone: "",
  lineId: `@${unbrokenProduct}`.slice(0, 80),
  wechatId: "",
  email: "",
  price: { item: unbrokenProduct, amount: 1234567.8912, currency: "THB", on: "2027-01-04" },
};

const unbrokenSupplierView: SupplierPage = {
  supplier: {
    ...supplierView.supplier,
    ...unbrokenListed,
    otherName: unbrokenName(4),
    country: unbrokenName(5),
    // Typed before LINE and WeChat had boxes of their own, and nobody has sorted it yet.
    phone: unbrokenName(6),
    wechatId: unbrokenProduct,
    email: `${unbrokenProduct}@sample.example`,
    goodToKnow: unbrokenProduct,
  },
  usualDays: null,
  prices: [
    {
      ...supplierPrice, item: unbrokenProduct, amount: 1234567.8912, unit: unbrokenProduct, leadTimeDays: 120,
      reference: tender.reference, standing: null,
    },
  ],
  orders: [
    { ...supplierView.orders[0], reference: tender.reference, isOwner: false, total: null },
    { ...supplierView.orders[0], id: "order-2", isSent: false },
  ],
};
