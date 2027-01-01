import { createHash } from "node:crypto";

import type { Locale } from "@/i18n/config";
import { signUp } from "@/lib/auth/signup";
import { plusDays, todayIn } from "@/lib/calendar-date";
import {
  getComparisonSheet,
  selectQuote,
  setLandedCost,
  setSellingPrice,
  type SheetItem,
} from "@/lib/comparison/sheet";
import { filesBucket } from "@/lib/files/files";
import type { FxBoundary } from "@/lib/fx/rates";
import { switchActiveOrg } from "@/lib/org/active-org";
import { createQuote, type QuoteFields } from "@/lib/quotes/quotes";
import { runInstantFromHeaders } from "@/lib/run-instant";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  createSessionClient,
  memoryCookieStore,
  type SessionCookieStore,
} from "@/lib/supabase/session-client";
import { addAssignee, createTender, getTender, type Tender } from "@/lib/tenders/tenders";

/**
 * Isolated per-journey world builder, backed by the same helpers the existing server
 * suites use (`createServiceClient`, `signIn`, `createTender`, `addAssignee`,
 * `createQuote`, `selectQuote`, `setLandedCost`, `setSellingPrice`).
 *
 * Every journey spins up its own made-up company, people and Tenders, and tears every
 * row down in `cleanup()` regardless of whether assertions passed or failed — so no
 * journey depends on another or on left-over data.
 */

export const journeyPassword = "correct-horse-battery-staple";

export type JourneyMember = {
  id: string;
  orgId: string;
  name: string;
  email: string;
  password: string;
  locale: Locale;
};

/** One price exactly as the database holds it. */
export type SavedPrice = {
  id: string;
  unitPrice: number;
  currency: string;
  /** In the Tender's Reporting Currency. */
  converted: number;
  quotedUnit: string;
  note: string | null;
};

/** A day no other suite writes an exchange rate for. */
const ratesDay = "2015-03-19";

/** One Tender Item exactly as the database holds it. */
export type SavedItem = {
  productName: string;
  description: string | null;
  quantity: number;
  unit: string;
  materialCode: string | null;
  clientRequestNumber: string | null;
};

export function todayInOrg(timezone = "Asia/Bangkok"): string {
  // Resolved through the ADR-0010 boundary rather than `new Date()`, keeping every
  // relative date valid regardless of when the suite runs.
  return todayIn(timezone, runInstantFromHeaders(new Headers()));
}

export function relativeDates(timezone = "Asia/Bangkok") {
  const today = todayInOrg(timezone);

  return {
    today,
    daysFromNow: (days: number) => plusDays(today, days),
  };
}

export class JourneyWorld {
  readonly run = crypto.randomUUID().slice(0, 8);
  private readonly service = createServiceClient();
  private readonly orgIds: string[] = [];
  private readonly userIds: string[] = [];
  private readonly sessions = new Map<string, SessionCookieStore>();
  private hasRates = false;

  /**
   * Creates an isolated made-up organisation on the seeded `paid` plan with an explicit
   * Reporting Currency (`THB` by default), so neither the money layer nor the currency
   * assumption depends on shared rows or schema defaults.
   */
  async createOrg(name: string, reportingCurrency = "THB"): Promise<string> {
    const { data, error } = await this.service
      .from("orgs")
      .insert({
        name: `${name} ${this.run}`,
        plan_id: "paid",
        reporting_currency: reportingCurrency,
      })
      .select("id")
      .single();

    if (error) throw error;

    this.orgIds.push(data.id);

    return data.id;
  }

  /**
   * Creates an auth user, `users` row (with `locale` pre-set so sign-in lands on
   * `/tenders` rather than the first-run language picker), and Membership.
   */
  async createMember(
    orgId: string,
    {
      name,
      emailPrefix,
      locale = "en",
      password = journeyPassword,
    }: {
      name: string;
      emailPrefix: string;
      locale?: Locale;
      password?: string;
    },
  ): Promise<JourneyMember> {
    const email = `${emailPrefix}-${this.run}@example.test`;
    const { data, error } = await this.service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (error) throw error;

    const id = data.user.id;
    this.userIds.push(id);

    const { error: profileError } = await this.service.from("users").insert({
      id,
      active_org_id: orgId,
      name,
      email,
      locale,
    });

    if (profileError) throw profileError;

    const { error: membershipError } = await this.service.from("memberships").insert({
      user_id: id,
      org_id: orgId,
    });

    if (membershipError) throw membershipError;

    return { id, orgId, name, email, password, locale };
  }

  /**
   * Signs up a made-up organisation through the app, which is the one way an Org Admin
   * comes to exist, from a request whose email is taken as read.
   */
  async signUpOrg(
    organisation: string,
    { name, emailPrefix, locale = "en" }: { name: string; emailPrefix: string; locale?: Locale },
  ): Promise<JourneyMember> {
    const email = `${emailPrefix}-${this.run}@example.test`;
    const token = crypto.randomUUID();
    const token_hash = createHash("sha256").update(token).digest("hex");
    const now = runInstantFromHeaders(new Headers());
    const requests = this.service.from("signup_requests");
    const { error } = await requests.insert({
      token_hash,
      email,
      name,
      organisation: `${organisation} ${this.run}`,
      reporting_currency: "THB",
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    });

    if (error) throw error;

    const code = process.env.SIGNUP_CODE;
    process.env.SIGNUP_CODE = "a-made-up-code";

    try {
      const signedUp = await signUp({ token, password: journeyPassword }, now);

      if (!signedUp.ok) throw new Error(`Could not sign up: ${signedUp.reason}`);

      const { userId: id, orgId } = signedUp;

      this.orgIds.push(orgId);
      this.userIds.push(id);

      const { error: localeError } = await this.service
        .from("users")
        .update({ locale })
        .eq("id", id);

      if (localeError) throw localeError;

      return { id, orgId, name, email, password: journeyPassword, locale };
    } finally {
      if (code === undefined) delete process.env.SIGNUP_CODE;
      else process.env.SIGNUP_CODE = code;

      await this.service.from("signup_requests").delete().eq("token_hash", token_hash);
    }
  }

  /** Has `cleanup()` remove somebody the app itself invited. */
  async adopt(email: string): Promise<void> {
    const { data, error } = await this.service
      .from("users")
      .select("id")
      .eq("email", email)
      .single();

    if (error) throw error;

    this.userIds.push(data.id);
  }

  /** Gives `member` a place in another organisation as well. */
  async joinOrg(member: JourneyMember, orgId: string): Promise<void> {
    const { error } = await this.service
      .from("memberships")
      .insert({ user_id: member.id, org_id: orgId });

    if (error) throw error;
  }

  /** Opens another of the member's organisations, as they would on another device. */
  async openOrg(member: JourneyMember, orgId: string): Promise<void> {
    if (!(await switchActiveOrg(orgId, await this.signedInStore(member)))) {
      throw new Error(`${member.email} could not open ${orgId}`);
    }
  }

  /** What the Owner has decided on an Item, as another device of theirs would read it. */
  async decidedOn(owner: JourneyMember, tenderId: string, itemId: string): Promise<SheetItem> {
    const { items } = await getComparisonSheet(tenderId, await this.signedInStore(owner));
    const item = items.find(({ id }) => id === itemId);

    if (!item) throw new Error(`No Item ${itemId}`);

    return item;
  }

  /**
   * Returns the test session for `member`: made once, then reused.
   */
  async signedInStore(member: JourneyMember): Promise<SessionCookieStore> {
    const cached = this.sessions.get(member.id);

    if (cached !== undefined) return cached;

    const { data, error } = await this.service.auth.admin.generateLink({
      type: "magiclink",
      email: member.email,
    });

    if (error || !data.properties?.hashed_token) {
      throw new Error(
        `Could not mint fixture session for ${member.email}: ${error?.message ?? "missing token"}`,
      );
    }

    const store = memoryCookieStore();
    const { error: verifyError } = await createSessionClient(store).auth.verifyOtp({
      type: "magiclink",
      token_hash: data.properties.hashed_token,
    });

    if (verifyError) {
      throw new Error(
        `Could not verify fixture session for ${member.email}: ${verifyError.message}`,
      );
    }

    this.sessions.set(member.id, store);

    return store;
  }

  /** Creates a Tender as `owner` through the app's own `createTender` helper. */
  async createTender(
    owner: JourneyMember,
    input: Omit<Parameters<typeof createTender>[0], "ownerUserId">,
  ): Promise<Tender> {
    const store = await this.signedInStore(owner);
    const result = await createTender({ ...input, ownerUserId: owner.id }, store);

    if (!result.ok) {
      throw new Error(`Could not create Tender: ${result.reason}`);
    }

    const tender = await getTender(result.tenderId, owner.orgId, store);

    if (!tender) {
      throw new Error(`Created Tender ${result.tenderId} could not be read back.`);
    }

    return tender;
  }

  async assign(owner: JourneyMember, tenderItemId: string, assignee: JourneyMember): Promise<void> {
    const result = await addAssignee(
      { tenderItemId, userId: assignee.id },
      await this.signedInStore(owner),
    );

    if (!result.ok) {
      throw new Error(`Could not assign ${assignee.email}: ${result.reason}`);
    }
  }

  /**
   * Records a Quote in the Tender's Reporting Currency (`THB` by default) with a
   * recording, rejecting FX boundary so `freezeRate` must short-circuit at
   * `currency === reporting` and any attempted live or fallback FX request fails loudly.
   */
  async enterQuote(
    assignee: JourneyMember,
    fields: Omit<QuoteFields, "currency"> & { currency?: string },
  ): Promise<string> {
    const fxCalls: string[] = [];
    const rejectingFxBoundary: FxBoundary = {
      fetch: async (input) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;

        fxCalls.push(url);
        throw new Error(
          `Blocked unexpected FX request during journey fixture setup: ${url}`,
        );
      },
    };

    const result = await createQuote(
      { currency: "THB", ...fields },
      await this.signedInStore(assignee),
      rejectingFxBoundary,
    );

    if (fxCalls.length > 0) {
      throw new Error(
        `Journey fixture enterQuote unexpectedly attempted FX fetch(es):\n- ${fxCalls.join("\n- ")}`,
      );
    }

    if (!result.ok) {
      throw new Error(`Could not create Quote: ${result.reason}`);
    }

    return result.quoteId;
  }

  async selectAndPrice(
    owner: JourneyMember,
    {
      tenderItemId,
      quoteId,
      landedCostPerUnit,
      sellingPricePerUnit,
    }: {
      tenderItemId: string;
      quoteId: string;
      landedCostPerUnit: number;
      sellingPricePerUnit: number;
    },
  ): Promise<void> {
    const store = await this.signedInStore(owner);
    const selected = await selectQuote({ tenderItemId, quoteId }, store);

    if (!selected.ok) throw new Error(`Could not select Quote: ${selected.reason}`);

    const cost = await setLandedCost(
      {
        tenderItemId,
        landedCostPerUnit,
        confirmedAt: runInstantFromHeaders(new Headers()),
      },
      store,
    );

    if (!cost.ok) throw new Error(`Could not set Landed Cost: ${cost.reason}`);

    const selling = await setSellingPrice({ tenderItemId, sellingPricePerUnit }, store);

    if (!selling.ok) throw new Error(`Could not set selling price: ${selling.reason}`);
  }

  /** The ids of every Tender the organisation has, straight from the database. */
  async savedTenderIds(orgId: string): Promise<string[]> {
    const { data, error } = await this.service.from("tenders").select("id").eq("org_id", orgId);

    if (error) throw error;

    return data.map((row) => row.id);
  }

  /** A Tender's Items in their own order, straight from the database. */
  async savedItems(tenderId: string): Promise<SavedItem[]> {
    const { data, error } = await this.service
      .from("tender_items")
      .select("product_name, description, quantity, unit, material_code, client_request_number")
      .eq("tender_id", tenderId)
      .order("ordinal")
      .order("id");

    if (error) throw error;

    return data.map((row) => ({
      productName: row.product_name,
      description: row.description,
      quantity: Number(row.quantity),
      unit: row.unit,
      materialCode: row.material_code,
      clientRequestNumber: row.client_request_number,
    }));
  }

  /** The prices of an Item, straight from the database. */
  async savedPrices(tenderItemId: string): Promise<SavedPrice[]> {
    const { data, error } = await this.service
      .from("quotes")
      .select("id, unit_price, currency, unit_price_reporting, quoted_unit, detail_notes")
      .eq("tender_item_id", tenderItemId);

    if (error) throw error;

    return data.map((row) => ({
      id: row.id,
      unitPrice: Number(row.unit_price),
      currency: row.currency,
      converted: Number(row.unit_price_reporting),
      quotedUnit: row.quoted_unit,
      note: row.detail_notes,
    }));
  }

  /**
   * Stores made-up rates for baht and yuan, which the app falls back to: nothing here reaches
   * the rate service.
   */
  async knowRates(): Promise<void> {
    this.hasRates = true;

    const { error } = await this.service.from("fx_rates").upsert(
      [
        { currency: "THB", as_of: ratesDay, rate_per_eur: 40 },
        { currency: "CNY", as_of: ratesDay, rate_per_eur: 8 },
      ],
      { onConflict: "currency,as_of" },
    );

    if (error) throw error;
  }

  /** The files listed on a Tender, straight from the database. */
  async savedFiles(
    tenderId: string,
  ): Promise<{ id: string; name: string; storagePath: string }[]> {
    const { data, error } = await this.service
      .from("tender_files")
      .select("id, file_name, storage_path")
      .eq("tender_id", tenderId);

    if (error) throw error;

    return data.map((row) => ({
      id: row.id,
      name: row.file_name,
      storagePath: row.storage_path,
    }));
  }

  /** The paths of the bytes Storage holds for a Tender, whether or not a row names them. */
  async storedFilePaths(orgId: string, tenderId: string): Promise<string[]> {
    const folder = `${orgId}/tenders/${tenderId}`;
    const { data, error } = await this.service.storage.from(filesBucket).list(folder);

    if (error) throw error;

    return data.map((object) => `${folder}/${object.name}`);
  }

  /**
   * Removes every row this journey created, in foreign-key order, and the stored bytes of
   * every file on its Tenders, which no foreign key reaches.
   *
   * Attempts every cleanup step even when an earlier one rejects, keeps failed IDs
   * tracked rather than silently dropping them, and throws with all collected errors so
   * teardown cannot report success while leaving test data behind.
   */
  async cleanup(): Promise<void> {
    const errors: string[] = [];

    // Before the Tenders, whose ids are what the stored paths are found by.
    for (const orgId of this.orgIds) {
      try {
        for (const tenderId of await this.savedTenderIds(orgId)) {
          const paths = await this.storedFilePaths(orgId, tenderId);

          if (paths.length === 0) continue;

          const { error } = await this.service.storage.from(filesBucket).remove(paths);

          if (error) throw error;
        }
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : JSON.stringify(cause);

        errors.push(`remove stored files for org ${orgId}: ${reason}`);
      }
    }

    if (this.orgIds.length > 0) {
      const { error: tendersError } = await this.service
        .from("tenders")
        .delete()
        .in("org_id", this.orgIds);

      if (tendersError) {
        errors.push(`delete tenders for orgs [${this.orgIds.join(", ")}]: ${tendersError.message}`);
      }

      const { error: suppliersError } = await this.service
        .from("suppliers")
        .delete()
        .in("org_id", this.orgIds);

      if (suppliersError) {
        errors.push(`delete suppliers for orgs [${this.orgIds.join(", ")}]: ${suppliersError.message}`);
      }
    }

    if (this.userIds.length > 0) {
      const failedUserIds = new Set<string>();
      const { error: usersError } = await this.service
        .from("users")
        .delete()
        .in("id", this.userIds);

      if (usersError) {
        errors.push(`delete users [${this.userIds.join(", ")}]: ${usersError.message}`);
        for (const id of this.userIds) failedUserIds.add(id);
      }

      for (const id of this.userIds) {
        const { error: authError } = await this.service.auth.admin.deleteUser(id);

        if (authError) {
          errors.push(`delete auth user ${id}: ${authError.message}`);
          failedUserIds.add(id);
        }
      }

      this.userIds.length = 0;
      this.userIds.push(...failedUserIds);
    }

    if (this.orgIds.length > 0) {
      const { error: orgsError } = await this.service
        .from("orgs")
        .delete()
        .in("id", this.orgIds);

      if (orgsError) {
        errors.push(`delete orgs [${this.orgIds.join(", ")}]: ${orgsError.message}`);
      } else {
        this.orgIds.length = 0;
      }
    }

    if (this.hasRates) {
      const { error } = await this.service.from("fx_rates").delete().eq("as_of", ratesDay);

      if (error) errors.push(`delete rates of ${ratesDay}: ${error.message}`);
      else this.hasRates = false;
    }

    this.sessions.clear();

    if (errors.length > 0) {
      throw new Error(`Journey fixture cleanup failed:\n- ${errors.join("\n- ")}`);
    }
  }
}
