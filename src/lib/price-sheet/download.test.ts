import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth/session";
import { setLandedCost, setSellingPrice, selectQuote } from "@/lib/comparison/sheet";
import { respondingRates } from "@/lib/fx/rate-stub";
import { readPriceSheetItems } from "@/lib/price-sheet/items";
import { cannotDownloadPriceSheet } from "@/lib/price-sheet/words";
import {
  createQuote,
  recordNoSupplierFound,
  ruleOutQuote,
  type QuoteFields,
} from "@/lib/quotes/quotes";
import { createServiceClient } from "@/lib/supabase/service-client";
import { memoryCookieStore, type SessionCookieStore } from "@/lib/supabase/session-client";
import { requestItems, shownPriceSheet } from "@/lib/tenders/request-items";
import { loadTenderScreen } from "@/lib/tenders/tender-screen";
import {
  addAssignee,
  createTender,
  getTender,
  setItemOutcome,
  updateTender,
  updateTenderItem,
} from "@/lib/tenders/tenders";

/**
 * The download itself, from the address to the bytes, against the real local Postgres:
 * who gets it, and that nothing the client must not see is anywhere in it.
 */

const browser = vi.hoisted(() => ({
  store: null as unknown,
  locale: "en",
}));

// The request's cookie jar: whoever is signed in, and the language they read in.
vi.mock("next/headers", () => ({
  cookies: async () => ({
    ...(browser.store as SessionCookieStore),
    get: (name: string) => (name === "NEXT_LOCALE" ? { name, value: browser.locale } : undefined),
  }),
  headers: async () => new Headers(),
}));

const { GET } = await import("@/app/(app)/tenders/[id]/price-sheet/route");

const password = "correct-horse-battery-staple";
const run = crypto.randomUUID().slice(0, 8);
const service = createServiceClient();

/** Every string the file must not hold, each one found nowhere else. */
const secret = {
  org: `Hiddenorg ${run}`,
  title: `Hiddentitle ${run}`,
  tenderNotes: `Hiddentendernote ${run}`,
  winner: `Hiddenwinner ${run}`,
  loser: `Hiddenloser ${run}`,
  country: `Hiddencountry ${run}`,
  quoteNotes: `Hiddenquotenote ${run}`,
  losingAlternative: `Hiddenalternative ${run}`,
  ruledOutNote: `Hiddenreason ${run}`,
  noSupplier: `Hiddenrefusal ${run}`,
  ownerName: `Hiddenowner ${run}`,
  mateName: `Hiddenmate ${run}`,
  adminName: `Hiddenadmin ${run}`,
};

const price = { landed: 3141.5926, selling: 5271.8281, quoted: 911.37, losing: 813.59, rate: 3.4519 };
const quantity = 40;

const people = {
  owner: { id: "", email: `sheet-hiddenowner-${run}@example.test`, name: secret.ownerName },
  mate: { id: "", email: `sheet-hiddenmate-${run}@example.test`, name: secret.mateName },
  admin: { id: "", email: `sheet-hiddenadmin-${run}@example.test`, name: secret.adminName },
  outsider: { id: "", email: `sheet-outsider-${run}@example.test`, name: "Outsider" },
};
type Person = keyof typeof people;

const planId = `plan-${run}-sheet`;
const noMoneyPlanId = `plan-${run}-sheet-no-money`;
const stores = {} as Record<Person, SessionCookieStore>;

let orgId = "";
let otherOrgId = "";
let tenderId = "";
let itemIds: string[] = [];

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`fixture refused: ${JSON.stringify(result)}`);

  return result as Extract<T, { ok: true }>;
}

async function createOrg(name: string): Promise<string> {
  const { data, error } = await service
    .from("orgs")
    .insert({ name, plan_id: planId })
    .select("id")
    .single();

  if (error) throw error;

  return data.id;
}

async function join(who: Person, org: string, isOrgAdmin = false) {
  const person = people[who];
  const { data, error } = await service.auth.admin.createUser({
    email: person.email,
    password,
    email_confirm: true,
  });

  if (error) throw error;

  person.id = data.user.id;

  const profile = await service
    .from("users")
    .insert({ id: person.id, active_org_id: org, name: person.name, email: person.email });
  const membership = await service
    .from("memberships")
    .insert({ user_id: person.id, org_id: org, is_org_admin: isOrgAdmin });

  if (profile.error ?? membership.error) throw profile.error ?? membership.error;

  stores[who] = memoryCookieStore();
  must(await signIn({ email: person.email, password }, stores[who]));
}

const tenderFields = () => ({
  clientName: "Lotus & Example Clinic",
  title: secret.title,
  dateReceived: "2026-08-01",
  internalQuoteDeadline: "2026-08-20",
  clientSubmissionDeadline: "2026-08-28",
  expectedDecisionDate: null,
  ownerUserId: people.owner.id,
  notes: secret.tenderNotes,
});

const asked = (productName: string) => ({
  productName,
  description: `${productName}, sterile`,
  quantity,
  unit: "carton",
  materialCode: `MC-${productName}`,
  clientRequestNumber: "REQ-88",
});

const quote = (fields: Partial<QuoteFields> & { tenderItemId: string }, as: Person) =>
  createQuote(
    {
      supplierName: secret.winner,
      unitPrice: price.quoted,
      currency: "CNY",
      quotedUnit: "carton",
      leadTimeDays: 14,
      matchType: "exact",
      alternativeProductName: null,
      detailNotes: secret.quoteNotes,
      quotedAt: "2026-08-05",
      ...fields,
    },
    stores[as],
    respondingRates(price.rate),
  ).then((result) => must(result).quoteId);

beforeAll(async () => {
  const uncapped = { open_tender_cap: null, membership_cap: null, photos_per_item_cap: null };
  const { error } = await service.from("plans").insert([
    { id: planId, ...uncapped, money_layer: true },
    { id: noMoneyPlanId, ...uncapped, money_layer: false },
  ]);

  if (error) throw error;

  orgId = await createOrg(secret.org);
  otherOrgId = await createOrg(`Outsiders ${run}`);
  await join("owner", orgId);
  await join("mate", orgId);
  await join("admin", orgId, true);
  await join("outsider", otherOrgId);

  const owner = stores.owner;

  ({ tenderId } = must(
    await createTender(
      { ...tenderFields(), items: ["Gauze", "Sutures", "Drapes", "Swabs", "Splints"].map(asked) },
      owner,
    ),
  ));
  itemIds = (await getTender(tenderId, orgId, owner))!.items.map((item) => item.id);

  const [gauze, sutures, drapes, swabs, splints] = itemIds;

  for (const userId of [people.owner.id, people.mate.id]) {
    must(await addAssignee({ tenderItemId: gauze, userId }, owner));
  }

  must(await addAssignee({ tenderItemId: sutures, userId: people.mate.id }, owner));

  // Gauze: an Alternative is Selected, beside one that lost and was ruled out.
  const winning = await quote(
    { tenderItemId: gauze, matchType: "alternative", alternativeProductName: "Cotton lint" },
    "mate",
  );
  const losing = await quote(
    {
      tenderItemId: gauze,
      supplierName: secret.loser,
      unitPrice: price.losing,
      matchType: "alternative",
      alternativeProductName: secret.losingAlternative,
    },
    "owner",
  );

  must(await selectQuote({ tenderItemId: gauze, quoteId: winning }, owner));
  must(
    await ruleOutQuote(
      { quoteId: losing, note: secret.ruledOutNote, ruledOutAt: new Date("2026-08-10T04:00:00Z") },
      owner,
    ),
  );
  must(
    await setLandedCost(
      { tenderItemId: gauze, landedCostPerUnit: price.landed, confirmedAt: new Date("2026-08-10T04:00:00Z") },
      owner,
    ),
  );
  must(await setSellingPrice({ tenderItemId: gauze, sellingPricePerUnit: price.selling }, owner));
  must(await recordNoSupplierFound({ tenderItemId: sutures, note: secret.noSupplier }, stores.mate));
  // Sutures stays without a price. Drapes is not bid and Swabs is cancelled, both priced.
  for (const tenderItemId of [drapes, swabs, splints]) {
    must(await setSellingPrice({ tenderItemId, sellingPricePerUnit: 2 }, owner));
  }

  const decidedAt = new Date("2026-08-11T04:00:00Z");

  must(await setItemOutcome({ itemId: drapes, outcome: "no_bid", decidedAt }, owner));
  must(await setItemOutcome({ itemId: swabs, outcome: "cancelled", decidedAt }, owner));

  await service.from("suppliers").update({ country: secret.country }).eq("org_id", orgId);
});

afterAll(async () => {
  for (const org of [orgId, otherOrgId].filter(Boolean)) {
    await service.from("tenders").delete().eq("org_id", org);
    await service.from("suppliers").delete().eq("org_id", org);
  }

  const ids = Object.values(people).map(({ id }) => id).filter(Boolean);

  await service.from("users").delete().in("id", ids);

  for (const id of ids) await service.auth.admin.deleteUser(id);

  await service.from("orgs").delete().in("id", [orgId, otherOrgId].filter(Boolean));
  await service.from("plans").delete().in("id", [planId, noMoneyPlanId]);
});

function download(
  as: Person | null,
  { id = tenderId, vat = "?vat=7", locale = "en" }: { id?: string; vat?: string; locale?: string } = {},
): Promise<Response> {
  browser.store = as === null ? memoryCookieStore() : stores[as];
  browser.locale = locale;

  return GET(new Request(`http://localhost/tenders/${id}/price-sheet${vat}`), {
    params: Promise.resolve({ id }),
  });
}

/** Every part of the file under its name, as it is stored and as a program would read it. */
async function everythingIn(response: Response): Promise<string> {
  expect(response.status).toBe(200);

  return Object.entries(unzipSync(new Uint8Array(await response.arrayBuffer())))
    .map(([path, bytes]) => {
      const xml = strFromU8(bytes);
      const read = xml
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, "&");

      return [path, xml, read].join("\n");
    })
    .join("\n");
}

const found = (words: string[], text: string) =>
  words.filter((word) => text.toLowerCase().includes(word.toLowerCase()));

describe("what is in the file", () => {
  /** The words above, and every figure and id the database has for them. */
  async function forbidden(): Promise<string[]> {
    const { data: quotes } = await service
      .from("quotes")
      .select("id, supplier_id, unit_price, fx_rate_mid, fx_rate_applied, unit_price_reporting, fx_rate_as_of")
      .in("tender_item_id", itemIds);

    expect(quotes).toHaveLength(2);

    const margin = price.selling - price.landed;

    return [
      ...Object.values(secret),
      ...Object.values(people).map(({ email }) => email),
      ...Object.values(people).map(({ id }) => id),
      ...quotes!.flatMap((row) => Object.values(row).map(String)),
      ...itemIds,
      tenderId,
      orgId,
      String(price.landed),
      String(price.landed * quantity),
      margin.toFixed(4),
      (margin * quantity).toFixed(2),
      "CNY",
      "Hidden",
    ];
  }

  it("is the Tender, its Items and their selling prices", async () => {
    const text = await everythingIn(await download("owner"));
    const wanted = [
      "Lotus & Example Clinic", "THB", "Gauze", "Gauze, sterile", "MC-Gauze", "REQ-88", "carton",
      "Offered instead", "Cotton lint", "Sutures", "Splints", "VAT 7%",
      // 5271.8281 × 40 = 210873.124, and 2 × 40 beside it in the totals.
      ">5271.8281<", ">210873.12<", ">14761.12<", ">225634.24<",
      ">210953.12<", ">14766.72<", ">225719.84<",
    ];

    expect(found(wanted, text)).toEqual(wanted);
  });

  it("is nothing we paid, nobody we asked and nothing we wrote to each other", async () => {
    const words = await forbidden();

    for (const locale of ["en", "zh-Hans"]) {
      expect(found(words, await everythingIn(await download("owner", { locale })))).toEqual([]);
    }
  });

  it("is searched by something that finds them when they are there", async () => {
    // A check must be able to fail (ADR-0016): one of the same words, on a field that is
    // the client's to see, and the same search.
    const [gauze] = itemIds;
    const describeAs = (description: string) =>
      service.from("tender_items").update({ description }).eq("id", gauze);

    await describeAs(`From ${secret.winner} at ${price.landed}`);

    try {
      expect(found(await forbidden(), await everythingIn(await download("owner")))).toEqual(
        expect.arrayContaining([secret.winner, String(price.landed)]),
      );
    } finally {
      await describeAs("Gauze, sterile");
    }
  });

  it("is not the Items we did not bid or the client cancelled", async () => {
    expect(found(["Drapes", "Swabs"], await everythingIn(await download("owner")))).toEqual([]);
  });

  it("is what the step on the screen said it would be", async () => {
    const screen = await loadTenderScreen(tenderId, { id: people.owner.id, orgId }, stores.owner);

    expect(screen).toMatchObject({
      screen: "comparison",
      priceSheet: {
        priced: 2,
        total: 3,
        leftOut: 2,
        alternatives: [{ productName: "Gauze", offeredInstead: "Cotton lint" }],
      },
    });
  });

  it("has its headings in the language the Owner uses", async () => {
    const text = await everythingIn(await download("owner", { locale: "zh-Hans" }));

    expect(found(["提供的替代品", "增值税 7%", "含税金额"], text)).toHaveLength(3);
    expect(text).not.toContain("Offered instead");
  });

  it("is every Item of the longest Tender there can be", async () => {
    const { tenderId: long } = must(
      await createTender({ ...tenderFields(), items: [asked("First")] }, stores.owner),
    );
    const { error } = await service.from("tender_items").insert(
      Array.from({ length: 999 }, (_unused, index) => ({
        org_id: orgId,
        tender_id: long,
        product_name: `Row ${index + 2}.`,
        quantity: 1,
        unit: "carton",
        ordinal: index + 1,
        selling_price_per_unit: 1,
      })),
    );

    if (error) throw error;

    const text = await everythingIn(await download("owner", { id: long }));

    expect(text.match(/Row \d+\./g)!.length).toBe(999 * 2);
    expect(text).toContain(">1068.93<");
    // 1,000 Items on a database every other suite is using at the same moment.
  }, 30_000);
});

describe("the answer", () => {
  it("is a file to keep, named after the Tender and never cached", async () => {
    const response = await download("owner");
    const reference = (await getTender(tenderId, orgId, stores.owner))!.reference;

    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${reference}-price-sheet.xlsx"`,
      "cache-control": "private, no-store",
    });
  });

  it.each(["", "?vat=", "?vat=7,5", "?vat=-1", "?vat=101"])("refuses the rate in %j", async (vat) => {
    expect((await download("owner", { vat })).status).toBe(400);
  });

  it("charges the rate it was asked for", async () => {
    expect(await everythingIn(await download("owner", { vat: "?vat=0" }))).toContain(
      "<v>210953.12</v></c><c r=\"K10\" s=\"8\"><v>0.00</v>",
    );
  });

  it("is of what the page showed, or is no file and says that something changed", async () => {
    const [gauze] = itemIds;
    const mark = async () => {
      const view = await loadTenderScreen(tenderId, { id: people.owner.id, orgId }, stores.owner);

      if (view.screen !== "comparison" || typeof view.priceSheet !== "object" || !view.priceSheet) {
        throw new Error("the Owner has no price sheet");
      }

      return view.priceSheet.mark;
    };
    const sell = async (sellingPricePerUnit: number) =>
      must(await setSellingPrice({ tenderItemId: gauze, sellingPricePerUnit }, stores.owner));
    const shown = await mark();
    const asked = `?shown=${shown}&vat=7`;

    expect((await download("owner", { vat: asked })).status).toBe(200);

    try {
      await sell(price.selling + 1);

      for (const locale of ["en", "zh-Hans"] as const) {
        const refused = await download("owner", { vat: asked, locale });

        expect(refused.status).toBe(409);
        expect(refused.headers.get("content-disposition")).toBeNull();
        expect(await refused.text()).toBe(cannotDownloadPriceSheet(locale, "changed"));
      }
      // As the page would ask once it is loaded again, and as one from before asks.
      expect((await download("owner", { vat: `?shown=${await mark()}&vat=7` })).status).toBe(200);
      expect((await download("owner")).status).toBe(200);
      // Nobody else is told that anything changed.
      expect((await download("mate", { vat: asked })).status).toBe(404);
    } finally {
      await sell(price.selling);
    }

    expect(await mark()).toBe(shown);
  });

  it("is no file either once the client's name or what they wrote of an item is another", async () => {
    const { tenderId: open } = must(
      await createTender({ ...tenderFields(), items: [asked("Bandage")] }, stores.owner),
    );
    const [{ id: itemId }] = (await getTender(open, orgId, stores.owner))!.items;
    const first = { ...asked("Bandage"), itemId };

    // What the page sends with the download.
    const shown = async () => {
      const view = await loadTenderScreen(open, { id: people.owner.id, orgId }, stores.owner);
      const { tender } = view;

      if (tender === null) throw new Error("the Owner has no request");

      return shownPriceSheet(tender, requestItems({ ...view, tender }, people.owner.id)).mark;
    };
    const status = async (mark: string) =>
      (await download("owner", { id: open, vat: `?shown=${mark}&vat=7` })).status;
    const changes = {
      "the client's name": () =>
        updateTender(
          { ...tenderFields(), tenderId: open, clientName: "Orchid Example Clinic" },
          new Date("2026-08-10T04:00:00Z"),
          stores.owner,
        ),
      "the specification": () =>
        updateTenderItem({ ...first, description: "Bandage, washed" }, stores.owner),
      "the material code": () => updateTenderItem({ ...first, materialCode: "MC-2" }, stores.owner),
      "the client's request number": () =>
        updateTenderItem({ ...first, clientRequestNumber: "REQ-89" }, stores.owner),
    };

    for (const [what, change] of Object.entries(changes)) {
      must(await updateTenderItem(first, stores.owner));

      const before = await shown();

      expect(await status(before), what).toBe(200);
      must(await change());
      expect(await status(before), what).toBe(409);
      expect(await status(await shown()), what).toBe(200);
    }
  }, 30_000);

  it("is a sheet with empty prices and zero totals while nothing has a price", async () => {
    const { tenderId: unpriced } = must(
      await createTender({ ...tenderFields(), items: [asked("Bandage")] }, stores.owner),
    );
    const [{ id: bandage }] = (await getTender(unpriced, orgId, stores.owner))!.items;

    must(await addAssignee({ tenderItemId: bandage, userId: people.owner.id }, stores.owner));
    must(
      await selectQuote(
        {
          tenderItemId: bandage,
          quoteId: await quote(
            { tenderItemId: bandage, matchType: "alternative", alternativeProductName: "Gauze roll" },
            "owner",
          ),
        },
        stores.owner,
      ),
    );

    const text = await everythingIn(await download("owner", { id: unpriced }));

    expect(found(["Bandage", "Gauze roll"], text)).toHaveLength(2);
    // The Item's row ends at its unit (H); the three totals are under it, each found
    // twice because `everythingIn` holds every part as stored and as read.
    expect(text).toMatch(/<c r="H7"[^>]*><v>\d+<\/v><\/c><\/row>/);
    expect(text.match(/<c r="[JKL]8" s="8"><v>0\.00<\/v>/g)).toHaveLength(3 * 2);
    expect(await loadTenderScreen(unpriced, { id: people.owner.id, orgId }, stores.owner)).toMatchObject({
      priceSheet: {
        priced: 0,
        total: 1,
        alternatives: [{ productName: "Bandage", offeredInstead: "Gauze roll" }],
      },
    });
  });

  it("is no sheet when every Item is not bid or cancelled", async () => {
    const { tenderId: over } = must(
      await createTender({ ...tenderFields(), items: [asked("Bandage")] }, stores.owner),
    );
    const [{ id }] = (await getTender(over, orgId, stores.owner))!.items;

    must(
      await setItemOutcome(
        { itemId: id, outcome: "no_bid", decidedAt: new Date("2026-08-11T04:00:00Z") },
        stores.owner,
      ),
    );

    expect((await download("owner", { id: over })).status).toBe(409);
  });
});

/** The address of the price sheet's own read of the Items. */
const ownRead = /tender_items\?.*offers:quotes/;

describe("when a read fails", () => {
  /** Answers 500 to the reads whose address matches, and lets every other one through. */
  async function failing<T>(address: RegExp, act: () => Promise<T>): Promise<T> {
    const real = globalThis.fetch;
    let failed = 0;
    const stub = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = decodeURIComponent(input instanceof Request ? input.url : String(input));

      if (!address.test(url)) return real(input, init);

      failed += 1;

      return Response.json({ message: "made to fail" }, { status: 500 });
    });

    try {
      return await act();
    } finally {
      stub.mockRestore();
      expect(failed).toBeGreaterThan(0);
    }
  }

  const screenNow = () => loadTenderScreen(tenderId, { id: people.owner.id, orgId }, stores.owner);

  it("never hides the Alternative when the Quotes did not come back", async () => {
    const [screen, items] = await failing(/\/rest\/v1\/quotes\?/, () =>
      Promise.allSettled([screenNow(), readPriceSheetItems(tenderId, stores.owner)]),
    );

    // The comparison sheet is not drawn without its Quotes, so neither is the step.
    expect(screen).toMatchObject({
      status: "rejected",
      reason: { message: expect.stringContaining("made to fail") },
    });
    // The price sheet does not go by that read, and still names what is offered instead.
    expect(items).toMatchObject({
      status: "fulfilled",
      value: expect.arrayContaining([
        expect.objectContaining({ productName: "Gauze", offeredInstead: "Cotton lint" }),
      ]),
    });
  });

  it("confirms nothing and downloads nothing when its own read did not come back", async () => {
    expect(await failing(ownRead, screenNow)).toMatchObject({ priceSheet: "unreadable" });
    expect((await failing(ownRead, () => download("owner"))).status).toBe(500);
  });

  it("does not take a plan that did not come back for one without prices", async () => {
    // Only the settings read. A plan known to be without the money layer answers null, which
    // the sheet's header reads as nothing left to price; "who gets it" below holds that one.
    const settingsRead = /\/rest\/v1\/orgs\?.*fx_buffer_pct/;

    expect(await screenNow()).toMatchObject({ moneyLayer: true, priceSheet: { priced: 2, total: 3 } });

    const unknown = await failing(settingsRead, screenNow);

    expect(unknown).toMatchObject({ moneyLayer: false, priceSheet: "unknown" });
    // The money stays off all the same.
    expect(JSON.stringify(unknown)).not.toContain(String(price.selling));
    expect((await failing(settingsRead, () => download("owner"))).status).toBe(404);
  });
});

/** The one sentence every refusal is, whatever it was refused for. */
const cannotDownload = {
  en: "This price sheet cannot be downloaded — go back and refresh the page.",
  "zh-Hans": "无法下载此价格表，请返回并刷新页面。",
};

describe("what a refusal says", () => {
  it.each(["en", "zh-Hans"] as const)("is one sentence in the reader's language (%s)", async (locale) => {
    for (const [status, response] of [
      [400, await download("owner", { vat: "?vat=101", locale })],
      [404, await download("mate", { locale })],
    ] as const) {
      expect(response.status).toBe(status);
      expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).toBe(cannotDownload[locale]);
    }
  });
});

describe("who gets it", () => {
  async function refused(response: Response) {
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(cannotDownload.en);
  }

  it("is not an Assignee, who sees no money (ADR-0020)", async () => {
    await refused(await download("mate"));
  });

  it("is not an Org Admin who does not own the Tender", async () => {
    await refused(await download("admin"));
  });

  it("is nobody in another organisation, and nobody signed out", async () => {
    await refused(await download("outsider"));
    await refused(await download(null));
  });

  it("is nobody, for a Tender that is not there", async () => {
    await refused(await download("owner", { id: crypto.randomUUID() }));
    await refused(await download("owner", { id: "not-an-id" }));
  });

  it("is not even worked out for anybody else", async () => {
    // Every Item's price and selection is behind the lock, so nobody else has an answer.
    expect(await readPriceSheetItems(tenderId, stores.owner)).toHaveLength(5);

    for (const who of ["mate", "admin"] as const) {
      expect(await readPriceSheetItems(tenderId, stores[who])).toBeNull();
    }
  });

  it("is not told to anybody else on the screen either", async () => {
    for (const who of ["mate", "admin"] as const) {
      expect(await loadTenderScreen(tenderId, { id: people[who].id, orgId }, stores[who])).not.toHaveProperty(
        "priceSheet",
      );
    }
  });

  it("is not read for the screen of anybody it is not for", async () => {
    /** How often drawing the screen asks for the price sheet's own Items. */
    async function reads(who: Person): Promise<number> {
      const calls = vi.spyOn(globalThis, "fetch");

      try {
        await loadTenderScreen(tenderId, { id: people[who].id, orgId }, stores[who]);

        return calls.mock.calls.filter(([input]) =>
          ownRead.test(decodeURIComponent(input instanceof Request ? input.url : String(input))),
        ).length;
      } finally {
        calls.mockRestore();
      }
    }

    // Control (ADR-0016): the Owner's screen does ask, and this sees it.
    expect(await reads("owner")).toBe(1);
    expect(await reads("mate")).toBe(0);
    expect(await reads("admin")).toBe(0);

    await service.from("orgs").update({ plan_id: noMoneyPlanId }).eq("id", orgId);

    try {
      expect(await reads("owner")).toBe(0);
    } finally {
      await service.from("orgs").update({ plan_id: planId }).eq("id", orgId);
    }
  });

  it("is not the Owner, on a plan without the money layer (ADR-0040)", async () => {
    await service.from("orgs").update({ plan_id: noMoneyPlanId }).eq("id", orgId);

    try {
      await refused(await download("owner"));
      expect(await loadTenderScreen(tenderId, { id: people.owner.id, orgId }, stores.owner)).toMatchObject({
        screen: "comparison",
        priceSheet: null,
      });
    } finally {
      await service.from("orgs").update({ plan_id: planId }).eq("id", orgId);
    }

    expect((await download("owner")).status).toBe(200);
  });
});
