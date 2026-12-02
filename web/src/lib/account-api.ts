/**
 * The account pages' deletion calls, backed by the desktop engine.
 *
 * Deletion state is what the engine's `/api/v1/me` proxy knows: the signed-in email. The account server has no
 * reauthentication record or deletion request route yet, so the two actions answer with an honest refusal
 * instead of pretending the request went through (see `docs/design/overture-adapter-gaps.md`).
 */

import { useQuery } from "@tanstack/react-query";

import { fetchMe } from "./me-api.ts";
import type { EngineClient } from "./engine-client.ts";

/** What the delete dialog needs to decide whether it may erase the account. */
export interface DeletionState {
  email: string;
  /**
   * Always false on the desktop: the account server does not record a recent reauthentication the engine could
   * read, so the dialog keeps asking for a link instead of offering a delete that would not be verified.
   */
  reauthenticated: boolean;
}

/**
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The signed-in email and the honest "not reauthenticated" flag.
 */
export async function fetchDeletionState(
  client?: EngineClient,
): Promise<DeletionState> {
  const me = await fetchMe(client);

  return {
    email: me.user?.email ?? "",
    reauthenticated: false,
  } satisfies DeletionState;
}

/**
 * @param enabled Whether the delete dialog is open.
 * @returns The React Query result for the deletion state.
 */
export function useDeletionState(enabled: boolean) {
  return useQuery({
    enabled,
    queryFn: async () => await fetchDeletionState(),
    queryKey: ["account-deletion"],
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 0,
  });
}

/**
 * Answers the dialog's request with a refusal because the account server has no reauthentication mail route.
 * @returns A non-ok response carrying the reason.
 */
export async function sendReauthLink() {
  return await Promise.resolve(
    refusalResponse(
      "Sending a reauthentication link is not available on this computer yet.",
    ),
  );
}

/**
 * Answers the dialog's request with a refusal because the account server has no deletion route.
 * @returns A non-ok response carrying the reason.
 */
export async function requestDeletion() {
  return await Promise.resolve(
    refusalResponse(
      "Erasing an account is not available on this computer yet.",
    ),
  );
}

/**
 * @param message The plain reason the dialog shows.
 * @returns A 501 JSON response shaped like the server's error body.
 */
function refusalResponse(message: string) {
  return Response.json({ message }, { status: 501 });
}
