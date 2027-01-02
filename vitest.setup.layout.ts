import { vi } from "vitest";

import "./vitest.setup.dom";

/**
 * `process`, for the one dependency in the tree that expects to be bundled by Next.
 *
 * `next/link` reads `process.env.__NEXT_ROUTER_BASEPATH` while its module is still
 * evaluating, and Next's own build replaces that expression at compile time. Vite serves
 * the module untouched to a real browser, where there is no `process` at all — so the
 * sheet's layout could not be measured without this, over a variable whose absence is the
 * whole answer anyway.
 */
globalThis.process ??= { env: {} } as typeof globalThis.process;

/**
 * **The server actions every screen in `@/test/screens` reaches for**, stubbed once.
 *
 * Every component in that record is presentational and asserts nothing about writes, but
 * a form reaching `useActionState` with an undefined action throws on render, and the
 * action modules themselves import `next/cache`, which has no `__dirname` in a browser
 * and takes the whole file down on import. So each renderer of the record has to answer
 * for all of them, whether or not it draws the screen that presses one.
 *
 * It was six copies of this block until #135 — the layout suites, the density budget, the
 * two switcher suites and the contact sheet — and adding the working sheet to the record
 * meant editing all six before any of them could import it again. That is the fragility
 * the record exists to remove: a screen added to it should confer its guards rather than
 * collect six edits, so the block that is the same in all six lives here, in the setup
 * file both browser projects already load.
 *
 * **What is deliberately still per file** is a stub that is not a stub of convenience: the
 * two switcher suites mock their own action to a promise that never settles, because a
 * spinner has to stay on screen to be measured. A `vi.mock` in a test file is registered
 * after this one and wins, which is what makes those overrides work.
 */
vi.mock("@/app/actions/auth", () => ({
  signOutAction: async () => ({}),
  signInAction: async () => ({}),
  setPasswordAction: async () => ({}),
  chooseLanguageAction: async () => ({}),
}));
// Its own module rather than `auth`, and reached only by the sign-up screen.
vi.mock("@/app/actions/signup", () => ({ signUpAction: async () => ({}) }));
vi.mock("@/app/actions/admin", () => ({
  inviteAction: async () => ({}),
  setWecomUseridAction: async () => ({}),
  sendTestMentionAction: async () => ({}),
  setMembershipDisabledAction: async () => ({}),
  setAccountantAction: async () => ({}),
  setGroupRobotAction: async () => ({}),
  setFxBufferAction: async () => ({}),
}));
// Its own module rather than `admin`, and reached only by the Billing screen: the three
// actions there end at Stripe rather than at a row of ours, which is a boundary of a
// different kind from everything in `admin` (#180).
vi.mock("@/app/actions/billing", () => ({
  beginTrialAction: async () => ({}),
  startCheckoutAction: async () => ({}),
  manageBillingAction: async () => ({}),
}));
vi.mock("@/app/actions/locale", () => ({ switchLocale: async () => ({}) }));
// Reached by the app bar's menu, on every screen in the record. The switcher it belongs
// to renders for nobody — it needs two live Memberships — but the module is imported
// whether or not anything draws it, and it reads `users.active_org_id` behind
// `server-only`, which is a throw on import rather than a screen that looks wrong.
vi.mock("@/app/actions/org", () => ({ switchOrg: async () => ({}) }));
vi.mock("@/app/actions/theme", () => ({ switchTheme: async () => ({}) }));
vi.mock("@/app/actions/tenders", () => ({
  createTenderAction: async () => ({}),
  updateTenderAction: async () => ({}),
  addTenderItemsAction: async () => ({}),
  updateTenderItemAction: async () => ({}),
  removeTenderItemAction: async () => ({}),
  addAssigneeAction: async () => ({}),
  addAssigneesToUnpricedAction: async () => ({}),
  removeAssigneeAction: async () => ({}),
  recordSubmissionAction: async () => ({}),
  clearSubmissionAction: async () => ({}),
  setItemOutcomeAction: async () => ({}),
}));
// The Owner's edit screen, and the Details of a client request.
vi.mock("@/app/actions/reference-images", () => ({
  signReferenceImageUploadsAction: async () => ({}),
  recordReferenceImagesAction: async () => ({}),
  assignReferenceImageAction: async () => ({}),
  removeReferenceImageAction: async () => ({}),
}));
// Both readers' Tender screens: the files are for everybody in the organisation.
vi.mock("@/app/actions/tender-files", () => ({
  signTenderFileUploadsAction: async () => ({}),
  recordTenderFilesAction: async () => ({}),
  removeTenderFileAction: async () => ({}),
}));
vi.mock("@/app/actions/papers", () => ({
  saveQuotationAction: async () => ({ id: "a-quotation" }),
  sendQuotationAction: async () => ({}),
  changeSentQuotationAction: async () => ({}),
  deleteDraftQuotationAction: async () => ({}),
  saveClientDetailsAction: async () => ({}),
  setCompanyDetailsAction: async () => ({}),
}));
vi.mock("@/app/actions/paper-pictures", () => ({
  signPaperPictureAction: async () => ({ ok: false, reason: "failed" }),
  keepPaperPictureAction: async () => ({ ok: false, reason: "failed" }),
}));
vi.mock("@/app/actions/orders", () => ({
  saveOrderAction: async () => ({ id: "an-order" }),
  sendOrderAction: async () => ({}),
  deleteDraftOrderAction: async () => ({}),
}));
vi.mock("@/app/actions/suppliers", () => ({
  saveSupplierAction: async () => ({ status: "failed" }),
  deleteSupplierAction: async () => ({}),
  askSupplierAction: async () => ({}),
}));
// The tax invoice pages go on to another one once something is saved. There is none here.
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push() {} }),
}));
vi.mock("@/app/actions/tax-invoices", () => ({
  signPoUploadAction: async () => ({ error: "failed" }),
  saveInvoiceClientAction: async () => ({}),
  savePoAction: async () => ({ error: "failed" }),
  saveInvoiceAction: async () => ({ id: "a-draft", version: 1 }),
  issueInvoiceAction: async () => ({ error: "failed" }),
  offeredNumberAction: async () => "INV-2701008",
}));
vi.mock("@/app/actions/bills", () => ({
  addBillFileAction: async () => ({ error: "failed" }),
  readBillFileAction: async () => ({}),
  removeBillFileAction: async () => ({}),
  saveBillAction: async () => ({ error: "failed" }),
  addTaxInvoiceAction: async () => ({ error: "failed" }),
  cancelBillAction: async () => ({}),
  billWithNumberAction: async () => null,
  billOrdersAction: async () => [],
  addBillSupplierAction: async () => ({ error: "failed" }),
  payBillsAction: async () => ({ error: "failed" }),
  undoBillPaymentAction: async () => ({}),
}));
vi.mock("@/app/actions/month", () => ({
  sayWhyMissingAction: async () => ({}),
  markMonthSentAction: async () => ({}),
  openPackAction: async () => ({ links: {} }),
}));
vi.mock("@/app/actions/accounting", () => ({
  savePaymentAction: async () => ({ error: "failed" }),
  undoPaymentAction: async () => ({}),
  signPaymentFileAction: async () => ({ error: "failed" }),
  addPaymentFileAction: async () => ({}),
  offeredReceiptNumberAction: async () => "RC-2700012",
  importInvoicesAction: async () => ({ error: "failed" }),
  undoImportAction: async () => ({}),
  usedNumbersAction: async () => [],
}));
vi.mock("@/app/actions/quotes", () => ({
  createQuoteAction: async () => ({}),
  updateQuoteAction: async () => ({}),
  deleteQuoteAction: async () => ({}),
  recordNoSupplierFoundAction: async () => ({}),
  clearNoSupplierFoundAction: async () => ({}),
  ruleOutQuoteAction: async () => ({}),
  reopenQuoteAction: async () => ({}),
}));
vi.mock("@/app/actions/quote-photos", () => ({
  recordQuotePhotosAction: async () => ({}),
  removeQuotePhotoAction: async () => ({}),
  signQuotePhotoUploadsAction: async () => ({}),
}));
vi.mock("@/app/actions/comparison", () => ({
  selectQuoteAction: async () => ({}),
  setLandedCostAction: async () => ({}),
  setSellingPriceAction: async () => ({}),
}));
