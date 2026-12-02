/**
 * TanStack Query hooks for the "Waiting for an account" panel (`docs/design/workday-sf-accounts.md` §4.1).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { applicationKeys } from "./review-queries.ts";
import { createAccount, loadWaitingAccountRows } from "./accounts-api.ts";
import type { WaitingAccountRow } from "./accounts.ts";

/** How often a row that is creating its account is read again. */
const CREATING_POLL_MS = 3000;

export const accountKeys = {
  waiting: ["accounts", "waiting"] as const,
};

/**
 * The jobs waiting for an account. While one is being created the list is read again every few seconds, so the
 * row moves on by itself when the engine finishes.
 * @returns The waiting rows query.
 */
export function useWaitingForAccount() {
  return useQuery({
    queryKey: accountKeys.waiting,
    queryFn: loadWaitingAccountRows,
    refetchInterval: (query) =>
      query.state.data?.some((row) => row.state === "creating") === true
        ? CREATING_POLL_MS
        : false,
  });
}

/**
 * Starts the account creation for one row. Refreshes the panel and the board when it settles.
 * @returns The create-account mutation.
 */
export function useCreateAccount() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (
      row: Pick<WaitingAccountRow, "applicationId" | "postingUrl">,
    ) => createAccount(row.applicationId, row.postingUrl),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: accountKeys.waiting });
      void client.invalidateQueries({ queryKey: applicationKeys.all });
    },
  });
}
