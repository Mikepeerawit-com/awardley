import { readFile } from "node:fs/promises";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { selectQuote, setLandedCost, setSellingPrice } from "@/lib/comparison/sheet";
import { respondingRates } from "@/lib/fx/rate-stub";
import { openTenderFile, removeTenderFile, signTenderFileUploads } from "@/lib/files/tender-files";
import { signQuotePhotoUploads } from "@/lib/images/quote-photos";
import { signReferenceImageUploads } from "@/lib/images/reference-images";
import { loadPriceSheet } from "@/lib/price-sheet/load";
import {
  clearRuledOut,
  createQuote,
  deleteQuote,
  recordNoSupplierFound,
  ruleOutQuote,
  updateQuote,
} from "@/lib/quotes/quotes";
import { createServiceClient } from "@/lib/supabase/service-client";
import { memoryCookieStore, type SessionCookieStore } from "@/lib/supabase/session-client";
import { loadTenderScreen } from "@/lib/tenders/tender-screen";
import {
  addAssignee,
  addTenderItems,
  createTender,
  getTender,
  removeAssignee,
  updateTender,
} from "@/lib/tenders/tenders";

/**
 * **A save lands in the organisation its form was drawn for, or nowhere.**
 *
 * The Active Org belongs to the person and not to the tab (ADR-0037). Somebody who runs two
 * organisations can have a form of one open, change to the other in a second tab or on their
 * phone, and press Save in the first. Every action is tried that way by an Org Admin of both,
 * so the only thing there is to refuse is which organisation it is.
 */

const jar = vi.hoisted(() => ({ current: null as unknown }));
/** The instant a page is asked for, where a test lets it be said. */
const { halfPastTen } = vi.hoisted(() => ({ halfPastTen: "2026-08-21T10:30:00Z" }));

vi.mock("next/headers", () => ({
  cookies: async () => jar.current,
  headers: async () => new Headers({ host: "localhost:3000", "x-run-instant": halfPastTen }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
}));
// A page is called here and not rendered: these stand for what it hands its figures to.
const { stand } = vi.hoisted(() => ({
  stand: (...names: string[]) =>
    Object.fromEntries(names.map((name) => [name, { [name]: () => null }[name]])),
}));

vi.mock("@/lib/theme/cookie", () => ({ getThemeChoice: async () => "system" }));
vi.mock("@/components/screen", () => stand("Screen"));
vi.mock("@/components/ui/screen-body", () => stand("Measure"));
vi.mock("@/components/settings/settings-screen", () => stand("SettingsScreen", "SettingsIndex"));
vi.mock("@/components/settings/wechat-section", () => stand("WechatSection"));
vi.mock("@/components/settings/signature-row", () => stand("SignatureRow"));
vi.mock("@/components/settings/settings-parts", () => stand("SettingsHead", "Ways"));
vi.mock("@/components/admin/currency-conversion-form", () => stand("CurrencyConversionForm"));
vi.mock("@/components/admin/membership-list", () => stand("MembershipList"));
vi.mock("@/components/admin/invite-form", () => stand("InviteForm"));
vi.mock("@/components/admin/group-robot-form", () => stand("GroupRobotForm", "GroupRobotStatus"));
vi.mock("@/components/admin/billing-portal-form", () => stand("BillingPortalForm"));
vi.mock("@/components/admin/billing-subscribe-form", () => stand("BillingSubscribeForm"));
vi.mock("@/components/admin/billing-trial-form", () => stand("BillingTrialForm"));
vi.mock("@/components/tenders/new-tender-form", () => stand("NewTenderForm"));
vi.mock("@/components/ui/section", () => stand("Section"));
vi.mock("@/components/ui/screen-header", () => stand("ScreenHeader"));
vi.mock("@/components/frame/page-org", () => stand("PageOrg"));
vi.mock("@/components/panel/panel-route", () => stand("PanelRoute"));
vi.mock("@/components/quotes/add-quote", () => stand("AddQuote"));
vi.mock("@/components/quotes/correct-quote", () => stand("CorrectQuote"));
vi.mock("@/components/request/request-screen", () => stand("RequestScreen"));
vi.mock("@/components/quotes/no-supplier-found-form", () => stand("NoSupplierFoundForm"));
vi.mock("@/components/quotes/quote-form", () => stand("QuoteForm"));
vi.mock("@/components/quotes/edit-quote-form", () => stand("EditQuoteForm"));
vi.mock("@/components/tenders/assignee-controls", () => stand("AssigneeControls"));
vi.mock("@/components/tenders/list-screen", () => stand("ListScreen"));
vi.mock("@/components/tenders/my-work-list", () => stand("MyWorkList"));
vi.mock("@/components/tenders/edit-tender-form", () => stand("EditTenderForm"));
vi.mock("@/components/tenders/reference-image-gallery", () => stand("ReferenceImageGallery"));
vi.mock("@/components/tenders/reference-image-uploader", () => stand("ReferenceImageUploader"));
vi.mock("@/components/tenders/tender-item-forms", () => stand("AddTenderItemsForm", "EditTenderItemForm"));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { rich: (key: string) => key }),
  getFormatter: async () => ({ dateTime: () => "a day" }),
}));

const admin = await import("./admin");
const billing = await import("./billing");
const comparison = await import("./comparison");
const paperPictures = await import("./paper-pictures");
const invoices = await import("./tax-invoices");
const accounting = await import("./accounting");
const bills = await import("./bills");
const suppliers = await import("./suppliers");
const quotes = await import("./quotes");
const quotePhotos = await import("./quote-photos");
const referenceImages = await import("./reference-images");
const tenderFiles = await import("./tender-files");
const tenders = await import("./tenders");

const service = createServiceClient();
const run = crypto.randomUUID().slice(0, 8);
const password = "correct-horse-battery-staple";
const webhook = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=made-up";

/** `shown` is on the screen; `active` is where the person has gone since; `foreign` is nobody's here. */
const orgs = { shown: "", active: "", foreign: "" };
const people = { admin: "", colleague: "" };
const emailOf = (who: string) => `shown-${who}-${run}@example.test`;

let store: SessionCookieStore;
/** Every request that would have left this machine. */
let outbound: string[] = [];
/** Every request at all, the database's included. */
let requests: string[] = [];
/**
 * What happens round the next question to `table`, each once and in this order: `before` it is
 * answered, or `after`, when the answer is on its way back.
 */
let interruptions: {
  table: string;
  before?: () => Promise<void>;
  after?: () => Promise<void>;
}[] = [];

beforeAll(async () => {
  for (const key of Object.keys(orgs) as (keyof typeof orgs)[]) {
    const { data, error } = await service
      .from("orgs")
      .insert({ name: `Shown ${key} ${run}`, plan_id: "paid", reporting_currency: "THB" })
      .select("id")
      .single();

    if (error) throw error;

    orgs[key] = data.id;
  }

  for (const who of Object.keys(people) as (keyof typeof people)[]) {
    const email = emailOf(who);
    const created = await service.auth.admin.createUser({ email, password, email_confirm: true });

    if (created.error) throw created.error;

    people[who] = created.data.user.id;

    const profile = await service.from("users").insert({
      id: people[who],
      active_org_id: orgs.active,
      name: email,
      email,
      wecom_userid: `${who}-${run}`,
    });

    if (profile.error) throw profile.error;

    const memberships = await service.from("memberships").insert(
      [orgs.shown, orgs.active].map((orgId) => ({
        user_id: people[who],
        org_id: orgId,
        is_org_admin: who === "admin",
      })),
    );

    if (memberships.error) throw memberships.error;
  }

  // Both have a group, so a test mention that is let through has somewhere to go.
  const robots = await service
    .from("group_robots")
    .insert([orgs.shown, orgs.active].map((orgId) => ({ org_id: orgId, webhook_url: webhook })));

  if (robots.error) throw robots.error;

  store = memoryCookieStore();

  const result = await signIn({ email: emailOf("admin"), password }, store);

  if (!result.ok) throw new Error(`Could not sign in: ${result.reason}`);

  jar.current = store;
});

beforeEach(() => {
  const real = globalThis.fetch;
  const local = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;

  outbound = [];
  requests = [];
  interruptions = [];

  // Nothing here may reach WeCom, Resend or Stripe, whatever a save is let do.
  vi.stubGlobal("fetch", async (...asked: Parameters<typeof fetch>) => {
    const url = asked[0] instanceof Request ? asked[0].url : String(asked[0]);

    requests.push(url);

    if (!url.startsWith(local)) {
      outbound.push(new URL(url).host);
      throw new TypeError(`Not from a test: ${new URL(url).host}`);
    }

    if (new URL(url).pathname !== `/rest/v1/${interruptions[0]?.table}`) return real(...asked);

    const { before, after } = interruptions.shift()!;

    await before?.();

    const answer = await real(...asked);

    await after?.();

    return answer;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  const orgIds = Object.values(orgs);
  const { data: invited } = await service
    .from("users")
    .select("id")
    .in("email", [emailOf("invited"), emailOf("other")]);
  const userIds = [...Object.values(people), ...(invited ?? []).map((row) => row.id)];

  await service.from("tenders").delete().in("org_id", orgIds);
  await service.from("suppliers").delete().in("org_id", orgIds);
  await service.from("group_robots").delete().in("org_id", orgIds);
  await service.from("users").delete().in("id", userIds);

  for (const id of userIds) await service.auth.admin.deleteUser(id);

  await service.from("orgs").delete().in("id", orgIds);
});

async function changeTo(orgId: string) {
  const { error } = await service
    .from("users")
    .update({ active_org_id: orgId })
    .eq("id", people.admin);

  if (error) throw error;
}

/** Every row the saves below could have written, in all of the organisations or in these. */
async function asItStands(orgIds = Object.values(orgs)) {
  const inThese = (table: string) => service.from(table).select("*").in("org_id", orgIds);
  const answers = await Promise.all([
    service.from("orgs").select("*").in("id", orgIds).order("id"),
    service.from("users").select("*").like("email", `shown-%-${run}@example.test`).order("id"),
    inThese("invite_sends").order("id"),
    inThese("group_robots").order("org_id"),
    inThese("tender_item_assignees").order("tender_item_id").order("user_id"),
    inThese("no_supplier_found").order("tender_item_id").order("user_id"),
    ...[
      "memberships",
      "tenders",
      "tender_items",
      "tender_files",
      "reference_images",
      "reminders",
      "suppliers",
      "clients",
      "quotes",
      "quote_photos",
    ].map((table) => inThese(table).order("id")),
  ]);

  return answers.map(({ data, error }) => {
    if (error) throw error;

    return data;
  });
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

type Save = (data: FormData) => Promise<unknown>;

const line = {
  productName: "Gloves",
  description: "",
  quantity: "1",
  unit: "piece",
  materialCode: "",
  clientRequestNumber: "",
};

const dates = {
  dateReceived: "2026-08-01",
  internalQuoteDeadline: "2026-08-20",
  clientSubmissionDeadline: "2026-08-28",
};

/** Every form that saves to the organisation itself, and what it posts. */
const saves: Record<string, [Save, () => Record<string, string>]> = {
  "a new Tender and its list": [
    (data) => tenders.createTenderAction({}, data),
    () => ({
      clientName: "Alderwood General Hospital",
      title: "Gloves",
      ...dates,
      ownerUserId: people.admin,
      itemList: JSON.stringify([line, { ...line, productName: "Masks" }]),
    }),
  ],
  "inviting a colleague": [
    (data) => admin.inviteAction({}, data),
    () => ({ name: "Suda Example", email: emailOf("invited") }),
  ],
  "a WeCom userid": [
    (data) => admin.setWecomUseridAction({}, data),
    () => ({ userId: people.colleague, wecomUserid: `suda-${run}` }),
  ],
  "a test mention": [
    (data) => admin.sendTestMentionAction({}, data),
    () => ({ userId: people.colleague }),
  ],
  "Disabling a colleague": [
    (data) => admin.setMembershipDisabledAction({}, data),
    () => ({ userId: people.colleague, intent: "disable" }),
  ],
  "making a colleague the accountant": [
    (data) => admin.setAccountantAction({}, data),
    () => ({ userId: people.colleague, intent: "give" }),
  ],
  "the Group Robot": [
    (data) => admin.setGroupRobotAction({}, data),
    () => ({ webhook: `${webhook}-too` }),
  ],
  "removing the Group Robot": [
    (data) => admin.setGroupRobotAction({}, data),
    () => ({ webhook: "", intent: "clear" }),
  ],
  "the FX Buffer": [(data) => admin.setFxBufferAction({}, data), () => ({ percent: "7" })],
  "a new client for an invoice": [
    (data) => invoices.saveInvoiceClientAction({}, data),
    () => ({ name: "Siam Lamp Works", paymentDays: "30" }),
  ],
  "a new supplier": [
    (data) => suppliers.saveSupplierAction(data),
    () => ({ name: "Rung Rueang Parts" }),
  ],
  "starting a trial": [(data) => billing.beginTrialAction({}, data), () => ({})],
  subscribing: [(data) => billing.startCheckoutAction({}, data), () => ({ quantity: "3" })],
  "the billing portal": [(data) => billing.manageBillingAction({}, data), () => ({})],
};

/** The form for `what`, saying it was drawn for each of `shownOrgIds`, or saying nothing. */
function save(what: string, ...shownOrgIds: string[]): Promise<unknown> {
  const [action, fields] = saves[what];
  const data = form(fields());

  for (const shownOrgId of shownOrgIds) data.append("shownOrgId", shownOrgId);

  return action(data);
}

/** How each of them says no: a form's `status`, or a Tender's `error`. */
const refusedAs = (what: string) =>
  what === "a new Tender and its list" ? { error: "other_org" } : { status: "other_org" };

describe.each(Object.keys(saves))("saved from another organisation: %s", (what) => {
  beforeEach(async () => {
    await changeTo(orgs.active);
  });

  it.each([
    ["the one it was drawn for", () => [orgs.shown]],
    ["an empty value", () => [""]],
    ["something that is no organisation", () => ["not-an-id"]],
    ["an organisation the person is not in", () => [orgs.foreign]],
    ["two at once", () => [`${orgs.active},${orgs.shown}`]],
    ["two, the right one first", () => [orgs.active, orgs.shown]],
    ["the right one twice", () => [orgs.active, orgs.active]],
  ])("writes and sends nothing when the form says %s", async (_said, shownOrgIds) => {
    const before = await asItStands();

    await expect(save(what, ...shownOrgIds())).resolves.toMatchObject(refusedAs(what));
    expect(await asItStands()).toEqual(before);
    expect(outbound).toEqual([]);
  });

  // Only a page from before forms said so posts nothing, and it has no words for this either.
  it("writes and sends nothing when the form does not say, and goes to the page that explains", async () => {
    const before = await asItStands();

    await expect(save(what)).rejects.toThrow(/^redirect:\/out-of-date$/);
    expect(await asItStands()).toEqual(before);
    expect(outbound).toEqual([]);
  });
});

describe("a picture for the company's papers, from another organisation", () => {
  const picture = `logo/${crypto.randomUUID()}.png`;

  it("gets nowhere to go, and is not kept", async () => {
    await changeTo(orgs.active);

    const refused = { ok: false, reason: "other_org" };
    const from = { kind: "logo" as const, shownOrgId: orgs.shown };
    const file = { type: "image/png", byteSize: 1000 };

    await expect(paperPictures.signPaperPictureAction({ ...from, file })).resolves.toEqual(refused);
    await expect(
      paperPictures.keepPaperPictureAction({ ...from, storagePath: `${orgs.active}/${picture}` }),
    ).resolves.toEqual(refused);
  });
});

it("gives the file of a client's PO nowhere to go from another organisation", async () => {
  await changeTo(orgs.active);

  const file = { name: "po.pdf", size: 1000 };

  await expect(
    invoices.signPoUploadAction({ file, shownOrgId: orgs.shown }),
  ).resolves.toEqual({ error: "other_org" });
  await expect(
    invoices.signPoUploadAction({ file, shownOrgId: orgs.active }),
  ).resolves.toMatchObject({ path: expect.stringContaining(orgs.active) });
});

it("gives a paper of a payment nowhere to go from another organisation", async () => {
  await changeTo(orgs.active);

  const file = { ending: "pdf" as const, size: 1000 };

  await expect(
    accounting.signPaymentFileAction({ file, shownOrgId: orgs.shown }),
  ).resolves.toEqual({ error: "other_org" });
  await expect(
    accounting.signPaymentFileAction({ file, shownOrgId: orgs.active }),
  ).resolves.toMatchObject({ path: expect.stringContaining(orgs.active) });
});

it("adds no supplier from a bill to another organisation", async () => {
  await changeTo(orgs.active);

  const says = { name: `Bolts ${run}`, legalName: "", taxNumber: "", branch: "" };
  const add = (shownOrgId: string) => bills.addBillSupplierAction({ says, sure: true, shownOrgId });

  await expect(add(orgs.shown)).resolves.toEqual({ error: "other_org" });
  await expect(add(orgs.active)).resolves.toEqual({ id: expect.any(String) });
});

it("brings no old sales list into another organisation", async () => {
  await changeTo(orgs.active);

  const asked = {
    request: crypto.randomUUID(),
    fileName: "Sales 2026.xlsx",
    waiting: 0,
    withVat: true,
    columns: {},
    prefix: "",
    rows: [],
  };

  await expect(
    accounting.importInvoicesAction({ asked, shownOrgId: orgs.shown }),
  ).resolves.toEqual({ error: "other_org" });
  await expect(
    accounting.importInvoicesAction({ asked, shownOrgId: orgs.active }),
  ).resolves.not.toEqual({ error: "other_org" });
});

describe("a page from an earlier version", () => {
  // Next writes the number of parameters into the address of an action. These two had none, and
  // keep both name and number, so that a page left open still finds them.
  it.each([
    ["starting a trial", billing.startTrialAction],
    ["the billing portal", billing.openPortalAction],
  ])("goes from its own action to the page that explains, asking nothing: %s", async (_what, action) => {
    expect(action).toHaveLength(0);
    await expect(action()).rejects.toThrow(/^redirect:\/out-of-date$/);
    expect(requests).toEqual([]);
  });

  // Next builds only the actions a screen refers to, and no form refers to those two.
  it("still finds them, because the billing page brings in every billing action", async () => {
    const page = await readFile("src/app/(app)/settings/billing/page.tsx", "utf8");

    expect(page).toMatch(/^import "@\/app\/actions\/billing";$/m);
  });

  it.each([
    ["starting a trial", billing.beginTrialAction],
    ["the billing portal", billing.manageBillingAction],
  ])("goes to the page that explains when there is no form at all: %s", async (_what, action) => {
    const before = await asItStands();

    await expect(action({}, undefined as unknown as FormData)).rejects.toThrow(
      /^redirect:\/out-of-date$/,
    );
    expect(await asItStands()).toEqual(before);
    expect(outbound).toEqual([]);
  });
});

describe("saved from the organisation it was drawn for", () => {
  beforeEach(async () => {
    await changeTo(orgs.active);
  });

  it.each([
    ["a test mention", { status: "send_failed" }],
    ["inviting a colleague", { status: "sent" }],
    ["a WeCom userid", { status: "saved" }],
    ["Disabling a colleague", { status: "disabled" }],
    ["the Group Robot", { status: "saved" }],
    ["the FX Buffer", { status: "saved" }],
    ["a new supplier", { status: "saved" }],
    ["the billing portal", { status: expect.not.stringMatching("other_org") }],
    ["subscribing", { status: expect.not.stringMatching("other_org") }],
    ["starting a trial", { status: expect.not.stringMatching("other_org") }],
  ])("goes through: %s", async (what, said) => {
    await expect(save(what, orgs.active)).resolves.toMatchObject(said);
  });

  it("goes through: a new Tender and its list", async () => {
    await expect(save("a new Tender and its list", orgs.active)).rejects.toThrow(
      /^redirect:\/tenders\/.+/,
    );
  });

  it("lands there, and leaves the other organisation as it was", async () => {
    const before = await asItStands([orgs.shown]);

    await service.from("tenders").delete().eq("org_id", orgs.active);
    await save("Disabling a colleague", orgs.active);
    await save("the Group Robot", orgs.active);
    await save("the FX Buffer", orgs.active);
    await expect(save("a new Tender and its list", orgs.active)).rejects.toThrow(/^redirect:/);

    const { data: tenderRows } = await service.from("tenders").select("org_id").in("org_id", Object.values(orgs));
    const { data: buffers } = await service.from("orgs").select("id, fx_buffer_pct").in("id", [orgs.shown, orgs.active]);
    const { data: robots } = await service.from("group_robots").select("org_id, webhook_url").in("org_id", Object.values(orgs));
    const { data: ended } = await service
      .from("memberships")
      .select("org_id")
      .eq("user_id", people.colleague)
      .not("disabled_at", "is", null);

    const buffer = (id: string) => Number(buffers?.find((org) => org.id === id)?.fx_buffer_pct);
    const robot = (id: string) => robots?.find((row) => row.org_id === id)?.webhook_url;

    expect(tenderRows).toEqual([{ org_id: orgs.active }]);
    expect([buffer(orgs.shown), buffer(orgs.active)]).toEqual([0.02, 0.07]);
    expect([robot(orgs.shown), robot(orgs.active)]).toEqual([webhook, `${webhook}-too`]);
    expect(ended).toEqual([{ org_id: orgs.active }]);
    expect(await asItStands([orgs.shown])).toEqual(before);
  });
});

/**
 * **The plan asked about is that of the organisation being saved to.** The person changes to
 * the other one after the save was authorised and before its plan is read, so an answer that
 * followed the Active Org would be the other organisation's.
 */
describe("saved while the person changes organisation", () => {
  const small = { plan_id: "free", paid_memberships: 1 };
  const large = { plan_id: "paid", paid_memberships: null };

  async function plans(shown: typeof small | typeof large, active: typeof small | typeof large) {
    for (const [id, plan] of [[orgs.shown, shown], [orgs.active, active]] as const) {
      const { error } = await service.from("orgs").update(plan).eq("id", id);

      if (error) throw error;
    }
  }

  beforeEach(async () => {
    await changeTo(orgs.shown);

    const { error } = await service
      .from("memberships")
      .update({ disabled_at: "2026-08-01T00:00:00Z" })
      .eq("user_id", people.colleague)
      .eq("org_id", orgs.shown);

    if (error) throw error;

    // As many open Tenders as the free plan has places for.
    await service.from("tenders").delete().in("org_id", Object.values(orgs));

    const opened = await service.from("tenders").insert({
      org_id: orgs.shown,
      owner_user_id: people.admin,
      client_name: "Alderwood General Hospital",
      title: "Gloves",
      date_received: dates.dateReceived,
      internal_quote_deadline: dates.internalQuoteDeadline,
      client_submission_deadline: dates.clientSubmissionDeadline,
    });

    if (opened.error) throw opened.error;
  });

  afterAll(async () => {
    await plans(large, large);
    await service.from("tenders").delete().in("org_id", Object.values(orgs));
    await service.from("memberships").update({ disabled_at: null }).eq("user_id", people.colleague);
  });

  const readmit: [Save, () => Record<string, string>] = [
    (data) => admin.setMembershipDisabledAction({}, data),
    () => ({ userId: people.colleague, intent: "readmit" }),
  ];
  const [invite, invited] = saves["inviting a colleague"];
  const mixed: Record<string, [Save, () => Record<string, string>, object]> = {
    "the FX Buffer": [...saves["the FX Buffer"], { status: "not_on_plan" }],
    "inviting a colleague": [invite, () => ({ ...invited(), email: emailOf("other") }), { status: "plan_limit" }],
    "readmitting a colleague": [...readmit, { status: "plan_limit" }],
    "a new Tender and its list": [...saves["a new Tender and its list"], { error: "plan_limit" }],
  };

  it.each(Object.keys(mixed))("is refused on its own organisation's plan: %s", async (what) => {
    await plans(small, large);

    const [action, fields, refusal] = mixed[what];
    const before = await asItStands();

    // There and back, so that nothing but the plan stands in the way.
    interruptions = [{ table: "orgs", before: () => changeTo(orgs.active) }];

    const answer = await action(form({ ...fields(), shownOrgId: orgs.shown })).catch(String);

    await changeTo(orgs.shown);
    expect(answer).toMatchObject(refusal);
    expect(await asItStands()).toEqual(before);
  });

  it.each([
    ["the FX Buffer", saves["the FX Buffer"], { status: "saved" }],
    ["readmitting a colleague", readmit, { status: "readmitted" }],
  ] as const)("goes through on its own organisation's plan: %s", async (_what, [action, fields], said) => {
    await plans(large, small);

    const other = await asItStands([orgs.active]);

    interruptions = [{ table: "orgs", before: () => changeTo(orgs.active) }];
    await expect(action(form({ ...fields(), shownOrgId: orgs.shown }))).resolves.toMatchObject(said);
    await changeTo(orgs.shown);
    expect(await asItStands([orgs.active])).toEqual(other);
  });
});

/** An Item is its Tender's organisation's, and so is the plan that reopening the Tender is asked of. */
it("reopens a Tender on the plan of the organisation it belongs to", async () => {
  const plan = (orgId: string, planId: string) =>
    service.from("orgs").update({ plan_id: planId }).eq("id", orgId);
  const tenderIn = async (orgId: string, outcome: "lost" | null) => {
    const tender = await service
      .from("tenders")
      .insert({
        org_id: orgId,
        owner_user_id: people.admin,
        client_name: "Alderwood General Hospital",
        title: "Gloves",
        date_received: dates.dateReceived,
        internal_quote_deadline: dates.internalQuoteDeadline,
        client_submission_deadline: dates.clientSubmissionDeadline,
      })
      .select("id")
      .single();

    if (tender.error) throw tender.error;

    const item = await service
      .from("tender_items")
      .insert({
        org_id: orgId,
        tender_id: tender.data.id,
        ordinal: 0,
        product_name: "Gloves",
        quantity: 1,
        unit: "piece",
        outcome,
        outcome_at: outcome === null ? null : "2026-08-29T00:00:00Z",
      })
      .select("id")
      .single();

    if (item.error) throw item.error;

    return { tenderId: tender.data.id as string, itemId: item.data.id as string };
  };

  // The other organisation has no place left; this one has no limit.
  await tenderIn(orgs.active, null);
  await plan(orgs.active, "free");

  const closed = await tenderIn(orgs.shown, "lost");

  await changeTo(orgs.active);
  interruptions = [{ table: "tender_items", before: () => changeTo(orgs.shown) }];

  const answer = await tenders.setItemOutcomeAction({}, form({ ...closed, outcome: "" }));
  const { data: item } = await service
    .from("tender_items")
    .select("outcome")
    .eq("id", closed.itemId)
    .single();

  await plan(orgs.active, "paid");
  await service.from("tenders").delete().in("org_id", Object.values(orgs));

  expect(answer.error).toBeUndefined();
  expect(item).toEqual({ outcome: null });
});

/**
 * **A save about something that already exists needs no such word from its form.** A Tender,
 * an Item and a Quote belong to one organisation, and are not found from another. Each of
 * these is posted from the wrong one first and then from the right one, where the very same
 * post goes through: what refused it was the organisation, and nothing else about it.
 */
describe("a form about something that exists, left open on the organisation it is in", () => {
  const its = { tender: "", item: "", spare: "", quote: "" };

  const pickedFile = { name: "spec.pdf", reportedType: "application/pdf", byteSize: 10 };

  const quoteFields = (supplierName: string) => ({
    tenderId: its.tender,
    tenderItemId: its.item,
    quoteId: its.quote,
    supplierName,
    unitPrice: "12",
    currency: "THB",
    quotedUnit: "piece",
    leadTimeDays: "",
    matchType: "exact",
    quotedAt: "2026-08-02",
  });

  // In an order in which each one is possible after the one before it.
  const edits: Record<string, () => Promise<unknown>> = {
    "a Tender's own fields": () =>
      tenders.updateTenderAction(
        {},
        form({ tenderId: its.tender, clientName: "Alderwood", title: "Masks", ...dates }),
      ),
    "a list added to a Tender": () =>
      tenders.addTenderItemsAction(
        {},
        form({ tenderId: its.tender, itemList: JSON.stringify([{ ...line, productName: "Caps" }]) }),
      ),
    "an Item": () =>
      tenders.updateTenderItemAction(
        {},
        form({
          tenderId: its.tender,
          itemId: its.item,
          itemProductName: "Nitrile gloves",
          itemQuantity: "4",
          itemUnit: "box",
        }),
      ),
    "removing an Item": () =>
      tenders.removeTenderItemAction({}, form({ tenderId: its.tender, itemId: its.spare })),
    "an Assignee": () =>
      tenders.addAssigneeAction(
        {},
        form({ tenderId: its.tender, itemId: its.item, userId: people.colleague }),
      ),
    "a new Quote": () => quotes.createQuoteAction({}, form(quoteFields("Example Supply"))),
    "a correction to a Quote": () => quotes.updateQuoteAction({}, form(quoteFields("Sample Trading"))),
    "Selecting a Quote": () => comparison.selectQuoteAction({}, form(quoteFields(""))),
    "a Landed Cost": () =>
      comparison.setLandedCostAction(
        {},
        form({ tenderId: its.tender, tenderItemId: its.item, landedCostPerUnit: "13" }),
      ),
    "a selling price": () =>
      comparison.setSellingPriceAction(
        {},
        form({ tenderId: its.tender, tenderItemId: its.item, sellingPricePerUnit: "20" }),
      ),
    "a place for a Quote Photo": () =>
      quotePhotos.signQuotePhotoUploadsAction({
        quoteId: its.quote,
        images: [{ contentType: "image/jpeg", byteSize: 10 }],
      }),
    "a place for a Reference Image": () =>
      referenceImages.signReferenceImageUploadsAction({
        tenderId: its.tender,
        images: [{ contentType: "image/jpeg", byteSize: 10 }],
      }),
    "a place for a file": () =>
      tenderFiles.signTenderFileUploadsAction({ tenderId: its.tender, files: [pickedFile] }),
    "the Bid going out": () => tenders.recordSubmissionAction({}, form({ tenderId: its.tender })),
    "an Outcome": () =>
      tenders.setItemOutcomeAction(
        {},
        form({ tenderId: its.tender, itemId: its.item, outcome: "lost" }),
      ),
  };

  /** The one shape every answer above comes to: whether it was refused. */
  const wentThrough = (save: Promise<unknown>) =>
    save.then(
      (answer) => {
        const { error, ok } = answer as { error?: string; ok?: boolean };

        return error === undefined && ok !== false;
      },
      (thrown: Error) => thrown.message.startsWith("redirect:"),
    );

  beforeAll(async () => {
    await changeTo(orgs.shown);

    const item = { productName: "Gloves", description: null, quantity: 2, unit: "box" };
    const created = await createTender(
      {
        clientName: "Alderwood General Hospital",
        title: "Gloves",
        ...dates,
        expectedDecisionDate: null,
        ownerUserId: people.admin,
        notes: null,
        items: [item, { ...item, productName: "Aprons" }],
      },
      store,
    );

    if (!created.ok) throw new Error(created.reason);

    const [first, second] = (await getTender(created.tenderId, orgs.shown, store))!.items;

    Object.assign(its, { tender: created.tenderId, item: first.id, spare: second.id });

    const assigned = await addAssignee({ tenderItemId: its.item, userId: people.admin }, store);

    if (!assigned.ok) throw new Error(assigned.reason);

    const quoted = await createQuote(
      {
        tenderItemId: its.item,
        supplierName: "Example Supply",
        unitPrice: 11,
        currency: "THB",
        quotedUnit: "box",
        leadTimeDays: null,
        matchType: "exact",
        alternativeProductName: null,
        detailNotes: null,
        quotedAt: "2026-08-02",
      },
      store,
    );

    if (!quoted.ok) throw new Error(quoted.reason);

    its.quote = quoted.quoteId;

    const selected = await selectQuote({ tenderItemId: its.item, quoteId: its.quote }, store);

    if (!selected.ok) throw new Error(selected.reason);
  });

  it.each(Object.keys(edits))("is refused from another, and changes neither: %s", async (what) => {
    await changeTo(orgs.active);

    const before = await asItStands();

    await expect(wentThrough(edits[what]())).resolves.toBe(false);
    expect(await asItStands()).toEqual(before);
    expect(outbound).toEqual([]);
  });

  it.each(Object.keys(edits))("goes through from its own: %s", async (what) => {
    await changeTo(orgs.shown);

    await expect(wentThrough(edits[what]())).resolves.toBe(true);
  });
});

type Drawn = { type?: unknown; props?: Record<string, unknown> };

/** What the page hands the component called `name`, wherever it is. */
function handedTo(name: string, drawn: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(drawn)) {
    return drawn.map((one) => handedTo(name, one)).find((props) => props !== undefined);
  }

  const { type, props } = (drawn ?? {}) as Drawn;

  if (typeof type === "function" && type.name === name) return props;

  return props === undefined ? undefined : handedTo(name, props.children);
}

/** The page, drawn while the person changes organisation as soon as it knows who they are. */
async function drawn(page: Promise<{ default: unknown }>, props: object = {}) {
  const draw = (await page).default as (props: object) => Promise<unknown>;

  interruptions = [{ table: "users", after: () => changeTo(orgs.active) }];

  let shown = await draw(props);

  // A page may leave the reading to one component of its own, on the server too.
  while (readsForItself(shown)) shown = await shown.type(shown.props);

  return shown;
}

function readsForItself(
  shown: unknown,
): shown is { type: (props: unknown) => Promise<unknown>; props: unknown } {
  const type = (shown as Partial<Drawn> | null)?.type;

  return typeof type === "function" && type.constructor.name === "AsyncFunction";
}

/**
 * **What is shown and what is saved by are the settings of one organisation**: the one the
 * request was authorised for. The person changes to the other one and, for a save, back again
 * while it is under way, so nothing but the setting itself can tell the two apart.
 */
describe("the settings a request goes by", () => {
  /** On either side of the date line, and so never on the same day. */
  const settings = {
    shown: { plan_id: "paid", fx_buffer_pct: 0.03, timezone: "Pacific/Pago_Pago" },
    active: { plan_id: "paid", fx_buffer_pct: 0.08, timezone: "Pacific/Kiritimati" },
  };

  async function set(which: keyof typeof settings, fields: Partial<(typeof settings)["shown"]>) {
    const { error } = await service.from("orgs").update(fields).eq("id", orgs[which]);

    if (error) throw error;
  }

  async function letGoFrom(orgId: string) {
    const all = service.from("memberships").update({ disabled_at: null });
    const none = await all.eq("user_id", people.colleague);
    const one = await service
      .from("memberships")
      .update({ disabled_at: "2026-08-01T00:00:00Z" })
      .eq("user_id", people.colleague)
      .eq("org_id", orgId);

    if (none.error ?? one.error) throw none.error ?? one.error;
  }

  /** In the other organisation from the moment the caller is known, and back before `table`. */
  const awayUntil = (table: string) => [
    { table: "users", after: () => changeTo(orgs.active) },
    { table, before: () => changeTo(orgs.shown) },
  ];

  /** In the other organisation for the one question of what the settings are. */
  const awayForTheSettings = () => [
    { table: "orgs", before: () => changeTo(orgs.active), after: () => changeTo(orgs.shown) },
  ];

  const tender = () => ({
    clientName: "Alderwood General Hospital",
    title: "Gloves",
    ...dates,
    expectedDecisionDate: null,
    ownerUserId: people.admin,
    notes: null,
  });

  async function aTender() {
    const items = [{ productName: "Gloves", description: null, quantity: 2, unit: "box" }];
    const created = await createTender({ ...tender(), items }, store);

    if (!created.ok) throw new Error(created.reason);

    const itemId = (await getTender(created.tenderId, orgs.shown, store))!.items[0].id;
    const assigned = await addAssignee({ tenderItemId: itemId, userId: people.admin }, store);

    if (!assigned.ok) throw new Error(assigned.reason);

    return { tenderId: created.tenderId, itemId };
  }

  beforeEach(async () => {
    await set("shown", settings.shown);
    await set("active", settings.active);
    await letGoFrom(orgs.shown);
    await changeTo(orgs.shown);
  });

  afterAll(async () => {
    await service.from("memberships").update({ disabled_at: null }).eq("user_id", people.colleague);
  });

  describe("on a page", () => {
    const searchParams = Promise.resolve({});

    it.each([
      ["people", () => import("@/app/(app)/settings/people/page"), "SettingsScreen"],
      ["the Group Robot", () => import("@/app/(app)/settings/group-robot/page"), "SettingsScreen"],
      ["the FX Buffer", () => import("@/app/(app)/settings/currency-conversion/page"), "SettingsScreen"],
      ["billing", () => import("@/app/(app)/settings/billing/page"), "SettingsScreen"],
      ["the list of them", () => import("@/app/(app)/settings/page"), "SettingsIndex"],
    ] as const)("has the plan of the organisation it names: %s", async (_what, page, screen) => {
      await set("active", { plan_id: "free" });

      const props = handedTo(screen, await drawn(page(), { searchParams }));

      expect(props).toMatchObject({ moneyLayer: true });
      expect(props?.orgId ?? (props?.account as { activeOrgId: string }).activeOrgId).toBe(orgs.shown);
    });

    it("shows the FX Buffer of the organisation it names", async () => {
      const page = await drawn(import("@/app/(app)/settings/currency-conversion/page"));

      expect(handedTo("SettingsScreen", page)).toMatchObject({ orgId: orgs.shown });
      expect(handedTo("CurrencyConversionForm", page)).toEqual({ percent: 3 });
    });

    it("shows the Memberships of the organisation it names", async () => {
      const page = await drawn(import("@/app/(app)/settings/people/page"));
      const { members } = handedTo("MembershipList", page) as {
        members: { id: string; disabledAt: string | null }[];
      };

      expect(handedTo("SettingsScreen", page)).toMatchObject({ orgId: orgs.shown });
      expect(members.map(({ id, disabledAt }) => [id, disabledAt !== null]).sort()).toEqual(
        [[people.admin, false], [people.colleague, true]].sort(),
      );
    });

    it("offers a new Tender the Owners and the day of the organisation it names", async () => {
      vi.stubEnv("ALLOW_RUN_INSTANT_HEADER", "true");

      const page = await drawn(import("@/app/(app)/tenders/new/page"));
      const form = handedTo("NewTenderForm", page) as { members: { id: string }[] };

      expect(form).toMatchObject({ orgId: orgs.shown, today: "2026-08-20" });
      expect(form.members.map(({ id }) => id)).toEqual([people.admin]);
    });
  });

  describe("for who may be given work", () => {
    it("refuses a new Tender's Owner who is live only in the other one", async () => {
      const before = await asItStands();

      interruptions = awayUntil("orgs");

      const answer = await createTender(
        { ...tender(), ownerUserId: people.colleague, items: [{ ...line, quantity: 1 }] },
        store,
      );

      await changeTo(orgs.shown);
      expect(answer).toEqual({ ok: false, reason: "unassignable" });
      expect(await asItStands()).toEqual(before);
    });

    it("takes a new Tender's Owner who is live here, and not in the other one", async () => {
      await letGoFrom(orgs.active);
      interruptions = awayUntil("orgs");

      const answer = await createTender(
        { ...tender(), ownerUserId: people.colleague, items: [{ ...line, quantity: 1 }] },
        store,
      );

      expect(answer).toMatchObject({ ok: true });
    });

    it.each([
      ["a Tender's new Owner", "tenders", (its: { tenderId: string }) =>
        updateTender(
          { tenderId: its.tenderId, ...tender(), ownerUserId: people.colleague },
          new Date(halfPastTen),
          store,
        )],
      ["an Assignee", "tender_items", (its: { itemId: string }) =>
        addAssignee({ tenderItemId: its.itemId, userId: people.colleague }, store)],
    ] as const)("refuses %s who is live only in the other one", async (_who, readFirst, save) => {
      const its = await aTender();
      const before = await asItStands();

      interruptions = [
        { table: readFirst, after: () => changeTo(orgs.active) },
        { table: readFirst === "tenders" ? "tenders" : "tender_item_assignees", before: () => changeTo(orgs.shown) },
      ];

      const answer = await save(its);

      await changeTo(orgs.shown);
      expect(answer).toEqual({ ok: false, reason: "unassignable" });
      expect(await asItStands()).toEqual(before);
    });
  });

  describe("for the rate a foreign Quote is kept at", () => {
    /** A currency and days of this suite's own: `fx_rates` belongs to no organisation. */
    const currency = "ILS";
    const [first, second] = ["2026-07-06", "2026-07-07"];
    const quote = {
      supplierName: "Example Supply",
      unitPrice: 100,
      quotedUnit: "box",
      leadTimeDays: null,
      matchType: "exact" as const,
      alternativeProductName: null,
      detailNotes: null,
    };
    const rates = (day: string) => respondingRates(0.25, day, currency);

    const kept = async (quoteId: string) => {
      const { data } = await service
        .from("quotes")
        .select("fx_rate_mid, fx_rate_applied")
        .eq("id", quoteId)
        .single();

      return [Number(data?.fx_rate_mid), Number(data?.fx_rate_applied)];
    };

    afterAll(async () => {
      await service.from("fx_rates").delete().gte("as_of", first).lte("as_of", second);
    });

    it("adds the FX Buffer of the organisation the Item is in", async () => {
      const { itemId } = await aTender();

      interruptions = awayForTheSettings();

      const created = await createQuote(
        { ...quote, tenderItemId: itemId, currency, quotedAt: first },
        store,
        rates(first),
      );

      if (!created.ok) throw new Error(created.reason);

      expect(interruptions).toEqual([]);
      expect(await kept(created.quoteId)).toEqual([0.25, expect.closeTo(0.25 * 1.03, 6)]);
    });

    it("adds the FX Buffer of the organisation the Quote is in when its day is corrected", async () => {
      const { itemId } = await aTender();
      const created = await createQuote(
        { ...quote, tenderItemId: itemId, currency, quotedAt: first },
        store,
        rates(first),
      );

      if (!created.ok) throw new Error(created.reason);

      interruptions = awayForTheSettings();

      expect(
        await updateQuote({ ...quote, quoteId: created.quoteId, quotedAt: second }, store, rates(second)),
      ).toEqual({ ok: true });
      expect(interruptions).toEqual([]);
      expect(await kept(created.quoteId)).toEqual([0.25, expect.closeTo(0.25 * 1.03, 6)]);
    });
  });

  it("dates a Tender's reminders by its own organisation's day", async () => {
    const { tenderId } = await aTender();
    const { data: reminders } = await service
      .from("reminders")
      .update({ sent: true })
      .eq("tender_id", tenderId)
      .select("milestone, days_before, due_date");
    const atDeadline = reminders!.find((row) => row.due_date === dates.internalQuoteDeadline)!;

    interruptions = awayForTheSettings();

    expect(
      await updateTender(
        { tenderId, ...tender(), internalQuoteDeadline: "2026-08-21" },
        // Still the 20th here, and already the 22nd in the other one.
        new Date(halfPastTen),
        store,
      ),
    ).toEqual({ ok: true });
    expect(interruptions).toEqual([]);

    const { data: moved } = await service
      .from("reminders")
      .select("due_date, sent")
      .eq("tender_id", tenderId)
      .eq("milestone", atDeadline.milestone)
      .eq("days_before", atDeadline.days_before)
      .single();

    expect(moved).toEqual({ due_date: "2026-08-21", sent: false });
  });

  it("holds a batch of pictures to its own organisation's plan", async () => {
    const { tenderId, itemId } = await aTender();
    const quoted = await createQuote(
      {
        tenderItemId: itemId,
        supplierName: "Example Supply",
        unitPrice: 11,
        currency: "THB",
        quotedUnit: "box",
        leadTimeDays: null,
        matchType: "exact",
        alternativeProductName: null,
        detailNotes: null,
        quotedAt: "2026-08-02",
      },
      store,
    );

    if (!quoted.ok) throw new Error(quoted.reason);

    await set("shown", { plan_id: "free" });

    const images = Array.from({ length: 10 }, () => ({ contentType: "image/jpeg", byteSize: 10 }));

    interruptions = awayForTheSettings();
    expect(
      await quotePhotos.signQuotePhotoUploadsAction({ quoteId: quoted.quoteId, images }),
    ).toEqual({ ok: false, reason: "plan_limit" });

    interruptions = awayForTheSettings();
    expect(await referenceImages.signReferenceImageUploadsAction({ tenderId, images })).toEqual({
      ok: false,
      reason: "plan_limit",
    });
  });

  it("gives out a price sheet on its own organisation's plan", async () => {
    const { tenderId } = await aTender();

    requests = [];
    await loadPriceSheet({ tenderId, vatRate: 7, at: new Date(halfPastTen) }, store);

    // It is asked for beside the Tender and not after it, so what is looked at is the question.
    expect(
      requests.map((url) => new URL(url)).filter((url) => url.pathname === "/rest/v1/orgs")
        .map((url) => url.searchParams.get("id")),
    ).toEqual([`eq.${orgs.shown}`]);
  });
});

/**
 * **Something of the other organisation is not there for a request let in for this one.** The
 * person follows a link to it, or saves it, and changes to its organisation as soon as the
 * request knows who they are: by then it can be read, but not beside this one's day, plan and
 * people. Each of these goes through when the person was there from the start.
 */
describe("a request let in for one organisation, about something in the other", () => {
  const its = { tender: "", item: "", quote: "", file: "", path: "" };
  const quote = {
    supplierName: "Told to one",
    unitPrice: 11,
    quotedUnit: "box",
    leadTimeDays: null,
    matchType: "exact" as const,
    alternativeProductName: null,
    detailNotes: null,
    quotedAt: "2026-08-02",
  };
  const fields = {
    clientName: "Alderwood General Hospital",
    title: "Gloves",
    ...dates,
    expectedDecisionDate: null,
    notes: null,
  };
  const anItem = { productName: "Gloves", description: null, quantity: 2, unit: "box" };
  const at = new Date(halfPastTen);
  const bucket = service.storage.from("files");

  beforeAll(async () => {
    await service.from("tenders").delete().in("org_id", Object.values(orgs));
    await service.from("memberships").update({ disabled_at: null }).eq("user_id", people.colleague);
    await changeTo(orgs.active);

    const created = await createTender(
      { ...fields, ownerUserId: people.admin, items: [anItem] },
      store,
    );

    if (!created.ok) throw new Error(created.reason);

    its.tender = created.tenderId;
    its.item = (await getTender(its.tender, orgs.active, store))!.items[0].id;

    const assigned = await addAssignee({ tenderItemId: its.item, userId: people.admin }, store);

    if (!assigned.ok) throw new Error(assigned.reason);

    const quoted = await createQuote(
      { ...quote, supplierName: "Example Supply", tenderItemId: its.item, currency: "THB" },
      store,
    );

    if (!quoted.ok) throw new Error(quoted.reason);

    its.quote = quoted.quoteId;
    its.path = `${orgs.active}/tenders/${its.tender}/${crypto.randomUUID()}.pdf`;

    const sent = await bucket.upload(its.path, new Blob(["%PDF-1.7"], { type: "application/pdf" }), {
      contentType: "application/pdf",
    });
    const kept = await service
      .from("tender_files")
      .insert({
        org_id: orgs.active,
        tender_id: its.tender,
        storage_path: its.path,
        file_name: "spec.pdf",
        content_type: "application/pdf",
        byte_size: 8,
        uploaded_by_user_id: people.admin,
      })
      .select("id")
      .single();

    if (sent.error ?? kept.error) throw sent.error ?? kept.error;

    its.file = kept.data!.id;
  });

  afterAll(async () => {
    await service.from("tenders").delete().in("org_id", Object.values(orgs));
    await bucket.remove([its.path]);
  });

  beforeEach(async () => {
    await changeTo(orgs.shown);
  });

  const to = (params: Record<string, string>) => ({
    params: Promise.resolve(params),
    searchParams: Promise.resolve({}),
  });

  const links: [string, () => Promise<{ default: unknown }>, () => object][] = [
    ["a Tender", () => import("@/app/(app)/tenders/[id]/page"), () => to({ id: its.tender })],
    [
      "a Tender to edit",
      () => import("@/app/(app)/tenders/[id]/edit/page"),
      () => to({ id: its.tender }),
    ],
    [
      "an Item to source",
      () => import("@/app/(app)/tenders/[id]/items/[itemId]/quote/page"),
      () => to({ id: its.tender, itemId: its.item }),
    ],
    [
      "a Quote to correct",
      () => import("@/app/(app)/tenders/[id]/items/[itemId]/quote/[quoteId]/edit/page"),
      () => to({ id: its.tender, itemId: its.item, quoteId: its.quote }),
    ],
    [
      "an Item in the panel to add a price",
      () => import("@/app/(app)/@panel/tenders/[id]/items/[itemId]/quote/page"),
      () => to({ id: its.tender, itemId: its.item }),
    ],
    [
      "a Quote in the panel to correct it",
      () => import("@/app/(app)/@panel/tenders/[id]/items/[itemId]/quote/[quoteId]/edit/page"),
      () => to({ id: its.tender, itemId: its.item, quoteId: its.quote }),
    ],
  ];

  it.each(links)("does not find %s", async (_what, page, props) => {
    await expect(drawn(page(), props())).rejects.toThrow(/^notFound$/);
  });

  it.each(links)("finds %s for somebody who was there from the start", async (_what, page, props) => {
    await changeTo(orgs.active);
    await expect(drawn(page(), props())).resolves.toBeDefined();
  });

  it("hands over nothing of a Tender it does not find", async () => {
    await changeTo(orgs.active);

    expect(
      await loadTenderScreen(its.tender, { id: people.admin, orgId: orgs.shown }, store),
    ).toMatchObject({ tender: null, items: [], referenceImages: [], files: [] });
  });

  it.each([
    ["as it was let in", 0],
    ["there from the start", 1],
  ])("lists the Tenders of its own organisation: %s", async (_what, total) => {
    await changeTo(total === 0 ? orgs.shown : orgs.active);

    const page = await drawn(import("@/app/(app)/tenders/page"), {
      searchParams: Promise.resolve({}),
    });

    expect(handedTo("ListScreen", page)).toMatchObject({ worklist: { total } });
  });

  it("lists the work of its own organisation", async () => {
    // Without a Quote of their own, the Item is still theirs to answer for.
    await service.from("quotes").update({ created_by_user_id: people.colleague }).eq("id", its.quote);

    const work = async () =>
      handedTo("MyWorkList", await drawn(import("@/app/(app)/my-work/page"))) as {
        items: { itemId: string }[];
      };

    try {
      expect((await work()).items).toEqual([]);
      await changeTo(orgs.active);
      expect((await work()).items.map(({ itemId }) => itemId)).toEqual([its.item]);
    } finally {
      await service.from("quotes").update({ created_by_user_id: people.admin }).eq("id", its.quote);
    }
  });

  it("says whether its own organisation has a Group Robot", async () => {
    await service.from("group_robots").delete().eq("org_id", orgs.active);

    try {
      const page = await drawn(import("@/app/(app)/settings/group-robot/page"));

      expect(handedTo("SettingsScreen", page)).toMatchObject({ orgId: orgs.shown });
      expect(handedTo("GroupRobotForm", page)).toEqual({ configured: true });
    } finally {
      await service.from("group_robots").insert({ org_id: orgs.active, webhook_url: webhook });
    }
  });

  const image = [{ contentType: "image/jpeg", byteSize: 10 }];

  it.each<[string, () => Promise<unknown>]>([
    ["a price sheet", () => loadPriceSheet({ tenderId: its.tender, vatRate: 7, at }, store)],
    ["a file", () => openTenderFile({ tenderId: its.tender, fileId: its.file }, store)],
    ["a file to remove", () => removeTenderFile(its.file, store)],
    [
      "a place for a file",
      () =>
        signTenderFileUploads(
          {
            tenderId: its.tender,
            files: [{ name: "spec.pdf", reportedType: "application/pdf", byteSize: 10 }],
          },
          store,
        ),
    ],
    [
      "a place for a Quote Photo",
      () => signQuotePhotoUploads({ quoteId: its.quote, images: image }, store),
    ],
    [
      "a place for a Reference Image",
      () => signReferenceImageUploads({ tenderId: its.tender, images: image }, store),
    ],
    [
      "a Tender's own fields and reminders",
      () => updateTender({ tenderId: its.tender, ...fields, title: "Masks" }, at, store),
    ],
    [
      "a list added to a Tender",
      () => addTenderItems({ tenderId: its.tender, items: [anItem] }, store),
    ],
    [
      "an Assignee",
      () => addAssignee({ tenderItemId: its.item, userId: people.colleague }, store),
    ],
    [
      "an Assignee to take off",
      () => removeAssignee({ tenderItemId: its.item, userId: people.admin }, store),
    ],
    [
      "an Item to give a Quote on",
      () => createQuote({ ...quote, tenderItemId: its.item, currency: "THB" }, store),
    ],
    ["a Quote", () => updateQuote({ ...quote, quoteId: its.quote }, store)],
    ["a Quote to rule out", () => ruleOutQuote({ quoteId: its.quote, ruledOutAt: at }, store)],
    ["a Quote to take back in", () => clearRuledOut(its.quote, store)],
    ["a Quote to Select", () => selectQuote({ tenderItemId: its.item, quoteId: its.quote }, store)],
    [
      "a Landed Cost",
      () =>
        setLandedCost({ tenderItemId: its.item, landedCostPerUnit: 13, confirmedAt: at }, store),
    ],
    [
      "a selling price",
      () => setSellingPrice({ tenderItemId: its.item, sellingPricePerUnit: 20 }, store),
    ],
    [
      "an Item nobody could supply",
      () => recordNoSupplierFound({ tenderItemId: its.item, note: null }, store),
    ],
    ["a Quote to delete", () => deleteQuote({ quoteId: its.quote }, store)],
  ])("does not find %s, and writes nothing", async (_what, act) => {
    const before = await asItStands();

    interruptions = [{ table: "users", after: () => changeTo(orgs.active) }];

    const answer = await act();

    expect(interruptions).toEqual([]);
    await changeTo(orgs.shown);
    expect(answer).toEqual({ ok: false, reason: "not_found" });
    expect(await asItStands()).toEqual(before);
  });

  it("gives a price sheet to somebody who was there from the start", async () => {
    await changeTo(orgs.active);
    expect(await loadPriceSheet({ tenderId: its.tender, vatRate: 7, at }, store)).toMatchObject({
      ok: true,
    });
  });
});
