/**
 * Engine calls for the "Waiting for an account" panel (`docs/design/workday-sf-accounts.md` §4.3). Every response is
 * checked against the shared contracts before the screen sees it. Nothing here chooses a tenant, an email or a
 * password: the engine takes those from the job, Settings and the generator.
 */

import {
  AccountCreateResponseSchema,
  MatchesResponseSchema,
} from "@overture/shared";
import type { AccountCreateRequest, MatchesResponse } from "@overture/shared";

import { engineClient } from "./engine.ts";
import { getApplication } from "./p7-api.ts";
import { ACCOUNT_FAMILY, waitingRowOf } from "./accounts.ts";
import type { WaitingAccountRow } from "./accounts.ts";

/** Pages read from the matches list; a bounded cap so a broken cursor cannot loop forever. */
const MAX_PAGES = 20;

/**
 * One screen of the Matches list, filtered to discovered jobs in the account families.
 * @param cursor The cursor of the screen to read, or null for the first.
 * @returns The screen.
 */
async function matchesScreen(cursor: string | null): Promise<MatchesResponse> {
  const params = new URLSearchParams({
    family: ACCOUNT_FAMILY,
    state: "discovered",
    limit: "100",
  });

  if (cursor !== null) {
    params.set("cursor", cursor);
  }

  return engineClient().request(
    "GET",
    `/api/v1/matches?${params.toString()}`,
    MatchesResponseSchema,
  );
}

/**
 * The application ids of every discovered job in the account families, read screen by screen. Each screen needs the
 * cursor of the one before, so the reads run in order; the page cap stops a broken cursor from looping.
 * @param cursor The cursor to start from, or null for the first screen.
 * @param found The ids read so far.
 * @param pages How many screens have been read.
 * @returns The application ids, in the engine's order.
 */
async function discoveredAccountApplicationIds(
  cursor: string | null,
  found: readonly string[],
  pages: number,
): Promise<string[]> {
  const screen = await matchesScreen(cursor);

  const ids = [
    ...found,
    ...screen.items.flatMap((item) =>
      item.applicationId === null ? [] : [item.applicationId],
    ),
  ];

  if (screen.nextCursor === null || pages + 1 >= MAX_PAGES) {
    return ids;
  }

  return discoveredAccountApplicationIds(screen.nextCursor, ids, pages + 1);
}

/**
 * The rows the panel shows: every discovered Workday or SuccessFactors job whose account is not ready yet.
 * @returns The rows, in the engine's order.
 */
export async function loadWaitingAccountRows(): Promise<WaitingAccountRow[]> {
  const ids = await discoveredAccountApplicationIds(null, [], 0);
  const details = await Promise.all(ids.map(async (id) => getApplication(id)));

  return details.flatMap((detail) => {
    const row = waitingRowOf(detail);

    return row === null ? [] : [row];
  });
}

/**
 * Starts the account creation for one job. Only called after the person ticks the terms and clicks the button.
 * @param applicationId The application the person chose.
 * @param postingUrl The public posting, sent as the terms link when it is a URL.
 * @returns The engine's answer, `creating` on success.
 */
export async function createAccount(applicationId: string, postingUrl: string) {
  const body: AccountCreateRequest = {
    consent: "create-account",
    acceptTerms: true,
  };

  if (URL.canParse(postingUrl)) {
    body.termsUrl = postingUrl;
  }

  return engineClient().request(
    "POST",
    `/api/v1/applications/${encodeURIComponent(applicationId)}/account`,
    AccountCreateResponseSchema,
    { body },
  );
}
