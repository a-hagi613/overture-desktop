/**
 * The billing screens' data, backed by the engine's `/api/v1/billing` and `/api/v1/me` proxies.
 *
 * The engine holds the device token and opens Stripe Checkout in the system browser; the webview only sees the
 * plan state and the hosted page to open. The desktop account server reports a plan, a status and the counters,
 * not Overture's full allowance ledger, so those rows carry honest zeros (see
 * `docs/design/overture-adapter-gaps.md`).
 */

import { useQuery } from "@tanstack/react-query";

import {
  BillingOpenResponseSchema,
  BillingResponseSchema,
  MeResponseSchema,
} from "@overture/shared/server-api";
import type { BillingResponse, MeResponse } from "@overture/shared/server-api";

import { engineClient } from "./engine.ts";
import type { EngineClient } from "./engine-client.ts";

/** One allowance row: what the plan granted, what is left and what the period used. */
export interface BillingAllowance {
  granted: number;
  left: number;
  used: number;
}

/** Overture's balance ledger. The desktop account server has no ledger, so unused rows are zero. */
export interface BillingBalance {
  expiring: { applications: number; expiresAt: number } | null;
  paid: BillingAllowance;
  released: number;
  reserved: number;
  trial: BillingAllowance;
  used: number;
}

/** The billing state the copied screens read. */
export interface BillingState {
  applicationsLeft: number;
  balance: BillingBalance;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
  customer: boolean;
  enabled: boolean;
  plan: "week" | "month" | null;
  planApplications: number;
  planKind: "month" | "none" | "trial" | "week";
  status: string | null;
  /** The owner plan: no application quota, so the counters above are not numbers to show. */
  unlimited: boolean;
}

/** The two plans Stripe Checkout sells. */
export type BillingPlan = "week" | "month";

const ZERO_ALLOWANCE = (): BillingAllowance => ({
  granted: 0,
  left: 0,
  used: 0,
});

/**
 * `billing.ts` already caches the raw server answer under `["billing"]`, so this shaped answer gets its own key.
 */
const billingKey = ["billing", "account"] as const;

/**
 * The plan and period quota in one account answer. The owner plan has no quota, so Overture's plan kinds cannot
 * name it: it is `unlimited` with zero counters.
 * @param plan The plan the server reported.
 * @param me The engine's parsed `/api/v1/me` answer, which holds the period counters.
 * @returns The plan kind, the quota and what is left of it.
 */
export function planQuotaOf(plan: MeResponse["plan"], me: MeResponse) {
  const { applications } = me.limits;

  return {
    applicationsLeft:
      applications === null ? 0 : Math.max(applications - me.usedPeriod, 0),
    planApplications: applications ?? 0,
    planKind: plan === "owner" ? ("none" as const) : plan,
    unlimited: plan === "owner",
  };
}

/**
 * Maps the desktop account server's plan answer onto Overture's billing shape.
 * @param billing The engine's parsed `/api/v1/billing` answer.
 * @param me The engine's parsed `/api/v1/me` answer, which holds the period counters.
 * @returns The billing state the copied screens render.
 */
export function billingStateFrom(
  billing: BillingResponse,
  me: MeResponse,
): BillingState {
  const quota = planQuotaOf(billing.plan, me);
  const { applicationsLeft, planKind, unlimited } = quota;

  const option = billing.plans.find((plan) => plan.kind === planKind);
  const planApplications = option?.applications ?? quota.planApplications;

  const allowance: BillingAllowance = {
    granted: planApplications,
    left: applicationsLeft,
    used: me.usedPeriod,
  };

  return {
    applicationsLeft,
    balance: {
      expiring: null,
      paid:
        planKind === "week" || planKind === "month"
          ? allowance
          : ZERO_ALLOWANCE(),
      released: 0,
      reserved: 0,
      trial: planKind === "trial" ? allowance : ZERO_ALLOWANCE(),
      used: me.usedPeriod,
    },
    cancelAtPeriodEnd: billing.cancelAtPeriodEnd,
    currentPeriodEnd:
      billing.currentPeriodEnd === null
        ? null
        : Date.parse(billing.currentPeriodEnd),
    customer: billing.hasCustomer,
    enabled: billing.enabled,
    plan: planKind === "week" || planKind === "month" ? planKind : null,
    planApplications,
    planKind,
    status: billing.status,
    unlimited,
  };
}

/**
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The plan state and the counters the engine proxies.
 */
export async function fetchBillingState(client: EngineClient = engineClient()) {
  const [billing, me] = await Promise.all([
    client.request("GET", "/api/v1/billing", BillingResponseSchema),
    client.request("GET", "/api/v1/me", MeResponseSchema),
  ]);

  return billingStateFrom(billing, me);
}

/**
 * @param options The poll interval while Checkout waits for Stripe's webhook.
 * @returns The account's plan and counters, shaped for the copied screens.
 */
export function useBilling(options?: {
  refetchInterval?: (
    data: BillingState | undefined,
    polls: number,
  ) => number | false;
}) {
  return useQuery({
    queryFn: async () => await fetchBillingState(),
    queryKey: billingKey,
    refetchInterval: (query) =>
      options?.refetchInterval?.(
        query.state.data,
        query.state.dataUpdateCount,
      ) ?? false,
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 0,
  });
}

/**
 * Starts Stripe Checkout for a plan.
 * @param plan The plan the user chose.
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The Checkout page the engine opened in the system browser.
 */
export async function startCheckout(
  plan: BillingPlan,
  client: EngineClient = engineClient(),
) {
  const response = await client.request(
    "POST",
    "/api/v1/billing/checkout",
    BillingOpenResponseSchema,
    { body: { plan } },
  );

  return response.url;
}

/**
 * Opens the Stripe customer portal, where plan switches, cancels and payment live.
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The portal page the engine opened in the system browser.
 */
export async function openPortal(client: EngineClient = engineClient()) {
  const response = await client.request(
    "POST",
    "/api/v1/billing/portal",
    BillingOpenResponseSchema,
  );

  return response.url;
}
