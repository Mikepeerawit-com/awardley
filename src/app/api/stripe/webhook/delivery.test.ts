import { NextRequest } from "next/server";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SubscriptionSnapshot } from "@/lib/billing/stripe";
import { createServiceClient } from "@/lib/supabase/service-client";
import { proxy } from "@/proxy";

import { POST } from "./route";

/**
 * One delivery from Stripe, the whole way: the proxy, the signature check, the re-read and
 * the organisation's row in the real local Postgres.
 *
 * Each step has a suite of its own — `src/proxy.test.ts`, `route.test.ts` beside this file
 * and `src/lib/billing/subscription.test.ts` — and all three passed while no event could
 * reach the handler. What is asserted here is only what none of them can say alone: that a
 * genuine event moves an organisation to the paid plan, and that a refused one, of a type
 * the handler *does* act on, leaves the row as it was and never asks Stripe anything.
 *
 * The stub stands at the Stripe boundary (ADR-0041). The route builds the real one itself
 * and takes no argument, so the module's factory is what is replaced; everything else in
 * that module, and `fetch`, is left alone.
 */

const retrieveSubscription = vi.hoisted(() =>
  vi.fn<(id: string) => Promise<SubscriptionSnapshot | null>>(),
);

vi.mock("@/lib/billing/stripe", async (original) => ({
  ...(await original<typeof import("@/lib/billing/stripe")>()),
  stripeBoundary: () => ({ retrieveSubscription }),
}));

const run = crypto.randomUUID().slice(0, 8);
const secret = "whsec_not_the_real_one";
const customerId = `cus_delivery_${run}`;
const subscriptionId = `sub_delivery_${run}`;

const service = createServiceClient();

let orgId = "";

const event = JSON.stringify({
  id: `evt_${run}`,
  object: "event",
  type: "customer.subscription.created",
  data: { object: { id: subscriptionId, object: "subscription" } },
});

function signatureOver(payload: string, signingSecret = secret): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret: signingSecret });
}

/** What Stripe gets back: the proxy's answer if it gives one, and the handler's if not. */
async function deliver(payload: string, signature?: string): Promise<Response> {
  const request = new NextRequest("https://tenders.example.test/api/stripe/webhook", {
    method: "POST",
    body: payload,
    headers: {
      "content-type": "application/json",
      ...(signature === undefined ? {} : { "stripe-signature": signature }),
    },
  });

  const gate = await proxy(request);

  return gate.headers.get("x-middleware-next") === "1" ? POST(request) : gate;
}

async function readOrg() {
  const { data, error } = await service.from("orgs").select("*").eq("id", orgId).single();

  if (error) throw error;

  return data;
}

beforeAll(async () => {
  const { data, error } = await service
    .from("orgs")
    .insert({ name: `Stripe delivery ${run}` })
    .select("id")
    .single();

  if (error) throw error;

  orgId = data.id;
});

afterAll(async () => {
  const { error } = await service.from("orgs").delete().eq("id", orgId);

  if (error) throw error;
});

beforeEach(async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_the_real_one");

  retrieveSubscription.mockReset().mockResolvedValue({
    id: subscriptionId,
    customerId,
    status: "active",
    quantity: 5,
    orgId,
  });

  const { error } = await service
    .from("orgs")
    .update({
      plan_id: "free",
      stripe_customer_id: customerId,
      stripe_subscription_id: null,
      stripe_subscription_status: null,
      paid_memberships: null,
    })
    .eq("id", orgId);

  if (error) throw error;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a delivery from Stripe", () => {
  it("moves an organisation with a paid subscription to the paid plan", async () => {
    const response = await deliver(event, signatureOver(event));

    expect(response.status).toBe(200);
    expect(retrieveSubscription).toHaveBeenCalledExactlyOnceWith(subscriptionId);
    expect(await readOrg()).toMatchObject({
      plan_id: "paid",
      stripe_subscription_id: subscriptionId,
      stripe_subscription_status: "active",
      paid_memberships: 5,
    });
  });

  it.each([
    ["forged", event, signatureOver(event, "whsec_guessed")],
    ["unsigned", event, undefined],
    ["altered", event.replace(".created", ".updated"), signatureOver(event)],
  ])("refuses a message that is %s, and changes nothing", async (_how, payload, signature) => {
    const before = await readOrg();

    const response = await deliver(payload, signature);

    expect(response.status).toBe(400);
    expect(retrieveSubscription).not.toHaveBeenCalled();
    expect(await readOrg()).toEqual(before);
  });
});
