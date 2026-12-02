/**
 * The plan step's billing calls (`docs/SPEC.md` §11.2).
 *
 * The engine holds the device token and opens Stripe Checkout in the system browser, so the webview asks the
 * engine for its billing state and for a hosted page; it never sees a Stripe key.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  BillingOpenResponseSchema,
  BillingResponseSchema,
} from "@overture/shared/server-api";
import type { PaidPlanKind } from "@overture/shared/plans";

import { engineClient } from "./engine.ts";

const billingKey = ["billing"] as const;

/**
 * @param options The poll interval while Checkout waits for Stripe's webhook.
 * @returns The account's plan and the plans this server sells, as the engine proxies them.
 */
export function useBilling(options: { refetchInterval?: number | false } = {}) {
  return useQuery({
    queryKey: billingKey,
    queryFn: async () =>
      engineClient().request("GET", "/api/v1/billing", BillingResponseSchema),
    refetchInterval: options.refetchInterval ?? false,
    refetchIntervalInBackground: true,
    retry: false,
  });
}

/**
 * @returns A mutation that opens Stripe Checkout for the chosen plan in the system browser.
 */
export function useStartCheckout() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (plan: PaidPlanKind) =>
      engineClient().request(
        "POST",
        "/api/v1/billing/checkout",
        BillingOpenResponseSchema,
        { body: { plan } },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: billingKey });
    },
  });
}

/**
 * @returns A mutation that opens the Stripe Customer Portal in the system browser.
 */
export function useOpenPortal() {
  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        "/api/v1/billing/portal",
        BillingOpenResponseSchema,
      ),
  });
}
