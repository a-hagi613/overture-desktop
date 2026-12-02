/**
 * `POST /internal/relay-admit` (`docs/SPEC.md` §13): the Worker's question to the AccountDO before a relay socket
 * opens. It is not under `/v1/*`, so the public Worker never forwards a client to it; only the Worker calls it.
 *
 * It answers with the account that owns the pairing, which the Worker uses to pick the RelayDO. It never answers
 * with a secret or a key.
 */

import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { pairings } from "@overture/shared/db/server-schema";

import {
  bearerToken,
  fail,
  readAccount,
  readJson,
  unauthorized,
} from "../account-context.ts";
import type { AccountContext } from "../account-context.ts";
import type { ServerEnv } from "../env.ts";
import { admitRelay, credentialRole } from "../relay-rules.ts";

const RelayAdmitRequestSchema = z.object({
  relayId: z.string().min(1).max(128),
  role: z.enum(["desktop", "phone"]),
});

export const RelayAdmitResponseSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(["desktop", "phone"]),
});

/**
 * Registers the relay admission route.
 * @param context The shared route context.
 * @returns The router.
 */
export function relayAdmitRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.post("/internal/relay-admit", async (c) => {
    const account = await readAccount(c, context);

    if (account === null) {
      return unauthorized(c);
    }

    const body = await readJson(c, RelayAdmitRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const expectedRole = credentialRole({
      hasDeviceToken: bearerToken(c.req.raw) !== null,
    });

    if (body.data.role !== expectedRole) {
      return fail(c, 403, "role_mismatch");
    }

    const pairing = context.db
      .select()
      .from(pairings)
      .where(eq(pairings.relayId, body.data.relayId))
      .get();

    const refusal = admitRelay(pairing ?? null, {
      userId: account.user.id,
      role: body.data.role,
    });

    if (refusal !== null) {
      return fail(c, refusal.status, refusal.error);
    }

    return c.json(
      RelayAdmitResponseSchema.parse({
        userId: account.user.id,
        role: body.data.role,
      }),
    );
  });

  return app;
}
