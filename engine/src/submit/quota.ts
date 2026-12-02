/**
 * The server quota claim and release (`docs/SPEC.md` §11.2, §15).
 *
 * `POST /v1/quota/claim` runs immediately before `submitting`; without a granted claim the executor does not
 * submit. `POST /v1/quota/release` gives the claim back when the submit was never clicked (the button vanished,
 * the page failed, or the engine crashed between the claim and the click). The server route is idempotent per
 * application id, so a retried claim for the same application is safe.
 */

import { z } from "zod";

import {
  QuotaClaimRequestSchema,
  QuotaClaimResponseSchema,
  QuotaRefusalSchema,
  QuotaReleaseRequestSchema,
} from "@overture/shared/server-api";

/** Why a claim did not grant a submit. */
export type QuotaClaimOutcome =
  | { kind: "granted"; remainingToday: number | null }
  | { kind: "refused"; reason: "daily_cap" | "period_cap" | "unknown_plan" }
  | { kind: "signed_out" }
  | { kind: "unreachable" };

/** The claim/release surface the executor and startup recovery share. */
export interface QuotaClient {
  claim: (applicationId: string) => Promise<QuotaClaimOutcome>;
  release: (applicationId: string) => Promise<void>;
}

/** How a request transports; injected so a test never opens a socket. */
export type QuotaSend = (url: string, init: RequestInit) => Promise<Response>;

/** Where the quota client sends and which token it presents. */
export interface QuotaClientOptions {
  /** The account server origin, such as `https://overture-next.<account>.workers.dev`. */
  serverOrigin: string;
  /** The sealed desktop device token; null means the user is signed out. */
  token: () => string | null;
  send: QuotaSend;
}

function join(origin: string, path: string): string {
  return `${origin.replace(/\/+$/u, "")}${path}`;
}

const JsonBodySchema = z.json();

async function readJson(response: Response) {
  try {
    const raw: unknown = await response.json();

    return JsonBodySchema.safeParse(raw).data ?? null;
  } catch {
    return null;
  }
}

/**
 * Builds the HTTP quota client.
 * @param options The server origin, token and transport.
 * @returns The client.
 */
export function createHttpQuotaClient(
  options: QuotaClientOptions,
): QuotaClient {
  const token = (): string | null => options.token()?.trim() ?? null;

  return {
    claim: async (applicationId): Promise<QuotaClaimOutcome> => {
      const deviceToken = token();

      if (deviceToken === null) {
        return { kind: "signed_out" };
      }

      let response: Response;

      try {
        response = await options.send(
          join(options.serverOrigin, "/v1/quota/claim"),
          {
            body: JSON.stringify(
              QuotaClaimRequestSchema.parse({ applicationId }),
            ),
            headers: {
              authorization: `Bearer ${deviceToken}`,
              "content-type": "application/json",
            },
            method: "POST",
          },
        );
      } catch {
        return { kind: "unreachable" };
      }

      if (response.status === 401) {
        return { kind: "signed_out" };
      }

      const body = await readJson(response);

      if (response.status === 429) {
        const refused = QuotaRefusalSchema.safeParse(body);

        return refused.success
          ? { kind: "refused", reason: refused.data.reason }
          : { kind: "unreachable" };
      }

      if (!response.ok) {
        return { kind: "unreachable" };
      }

      const granted = QuotaClaimResponseSchema.safeParse(body);

      return granted.success
        ? {
            kind: "granted",
            remainingToday: granted.data.remainingToday,
          }
        : { kind: "unreachable" };
    },
    release: async (applicationId): Promise<void> => {
      const deviceToken = token();

      if (deviceToken === null) {
        return;
      }

      try {
        await options.send(join(options.serverOrigin, "/v1/quota/release"), {
          body: JSON.stringify(
            QuotaReleaseRequestSchema.parse({ applicationId }),
          ),
          headers: {
            authorization: `Bearer ${deviceToken}`,
            "content-type": "application/json",
          },
          method: "POST",
        });
      } catch {
        // A release that cannot reach the server is retried by the next recovery pass; nothing is submitted
        // without a fresh claim, so losing this request never causes a second application.
      }
    },
  };
}

/**
 * A claim outcome as the executor logs it: no answer values, only the refusal or the remaining count.
 * @param outcome The claim outcome.
 * @returns The log-safe label.
 */
export function quotaOutcomeLabel(outcome: QuotaClaimOutcome): string {
  if (outcome.kind === "granted") {
    return "granted";
  }

  if (outcome.kind === "refused") {
    return `refused:${outcome.reason}`;
  }

  return outcome.kind;
}
