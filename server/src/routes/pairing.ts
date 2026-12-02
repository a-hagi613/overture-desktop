/**
 * `POST /v1/pair/start`, `POST /v1/pair/finish` and `GET /v1/pair/status` (`docs/SPEC.md` §13).
 *
 * The desktop opens a pairing with a verifier of the QR's secret. The phone, signed in to the same account, finishes
 * it by revealing the auth key; the single conditional UPDATE below is the only place a pairing is consumed, so two
 * racing finishes can never both succeed. The server never sees the pairing secret itself.
 */

import { and, eq, gt, isNull } from "drizzle-orm";
import { Hono } from "hono";

import {
  PairFinishRequestSchema,
  PairFinishResponseSchema,
  PairStartRequestSchema,
  PairStartResponseSchema,
  PairStatusResponseSchema,
} from "@overture/shared/server-api";
import { pairings } from "@overture/shared/db/server-schema";
import { verifierMatches } from "@overture/shared/pairing";

import { admissionRateLimit } from "../auth/rate-limit-policy.ts";
import {
  fail,
  readAccount,
  readJson,
  unauthorized,
} from "../account-context.ts";
import type { AccountContext, AppContext } from "../account-context.ts";
import type { ServerEnv } from "../env.ts";
import {
  finishRefusal,
  pairingExpiry,
  pairingState,
} from "../pairing-rules.ts";

/**
 * Registers the pairing routes.
 * @param context The shared route context.
 * @returns The router.
 */
export function pairingRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.post("/v1/pair/start", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const limited = admissionRateLimit(
      context,
      `pair-start:${account.user.id}`,
    );

    if (limited !== null) {
      return limited;
    }

    const body = await readJson(c, PairStartRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const now = context.now();

    const existing = context.db
      .select({ relayId: pairings.relayId })
      .from(pairings)
      .where(eq(pairings.relayId, body.data.relayId))
      .get();

    if (existing !== undefined) {
      return fail(c, 409, "relay_id_in_use");
    }

    const expiresAt = pairingExpiry(now);

    context.db
      .insert(pairings)
      .values({
        relayId: body.data.relayId,
        userId: account.user.id,
        desktopPublicKey: body.data.desktopPublicKey,
        phonePublicKey: null,
        verifier: body.data.verifier,
        expiresAt,
        consumedAt: null,
        createdAt: new Date(now).toISOString(),
        revokedAt: null,
      })
      .run();

    return c.json(PairStartResponseSchema.parse({ expiresAt }));
  });

  app.post("/v1/pair/finish", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const limited = admissionRateLimit(context, `pair:${account.user.id}`);

    if (limited !== null) {
      return limited;
    }

    const body = await readJson(c, PairFinishRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    return await finishPairing(c, context, account.user.id, body.data);
  });

  app.get("/v1/pair/status", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const relayId = c.req.query("relayId") ?? "";

    const pairing = context.db
      .select()
      .from(pairings)
      .where(eq(pairings.relayId, relayId))
      .get();

    if (pairing === undefined || pairing.userId !== account.user.id) {
      return fail(c, 404, "pairing_not_found");
    }

    return c.json(
      PairStatusResponseSchema.parse({
        state: pairingState(pairing, context.now()),
        phonePublicKey: pairing.phonePublicKey,
      }),
    );
  });

  return app;
}

/**
 * Checks the auth key, then consumes the pairing with one conditional UPDATE.
 * @param c The request context.
 * @param context The shared route context.
 * @param userId The signed-in account.
 * @param input The phone's public key and auth key.
 * @returns The response.
 */
async function finishPairing(
  c: AppContext,
  context: AccountContext,
  userId: string,
  input: { relayId: string; phonePublicKey: string; authKey: string },
): Promise<Response> {
  const pairing = context.db
    .select()
    .from(pairings)
    .where(eq(pairings.relayId, input.relayId))
    .get();

  const authKeyMatches =
    pairing === undefined
      ? false
      : await verifierMatches(input.authKey, pairing.verifier);

  const refusal = finishRefusal(pairing ?? null, {
    userId,
    nowMs: context.now(),
    authKeyMatches,
  });

  if (refusal !== null) {
    return fail(c, refusal.status, refusal.error);
  }

  const nowIso = new Date(context.now()).toISOString();

  const consumed = context.db
    .update(pairings)
    .set({ consumedAt: nowIso, phonePublicKey: input.phonePublicKey })
    .where(
      and(
        eq(pairings.relayId, input.relayId),
        eq(pairings.userId, userId),
        isNull(pairings.consumedAt),
        gt(pairings.expiresAt, nowIso),
      ),
    )
    .returning({ relayId: pairings.relayId })
    .all();

  if (consumed.length !== 1) {
    return fail(c, 409, "pairing_consumed");
  }

  return c.json(PairFinishResponseSchema.parse({ paired: true }));
}
