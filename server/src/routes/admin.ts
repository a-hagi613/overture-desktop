/**
 * `/v1/admin/*` (`docs/SPEC.md` §11.4): invite, plan and revoke, called only with `ADMIN_TOKEN`.
 *
 * There is no admin web UI. The CLI (`bun run admin …`, `server/src/admin.ts`) is the only client, so every route
 * requires a bearer token compared in constant time; nothing here accepts a cookie session.
 */

import { eq } from "drizzle-orm";
import { Hono } from "hono";

import {
  AdminInviteRequestSchema,
  AdminPlanRequestSchema,
  AdminRevokeRequestSchema,
} from "@overture/shared/server-api";
import { invites, users } from "@overture/shared/db/server-schema";

import { constantTimeEqual } from "../crypto.ts";
import { normaliseEmail, setPlan } from "../auth/accounts.ts";
import { revokeUserSessions } from "../auth/session.ts";
import { adminRateLimit } from "../auth/rate-limit-policy.ts";
import { clientIp } from "../client-ip.ts";
import { bearerToken, fail, readJson } from "../account-context.ts";
import type { AccountContext } from "../account-context.ts";
import { recentUsage } from "../ai/usage-store.ts";
import type { ServerEnv } from "../env.ts";

function adminToken(env: ServerEnv): string | null {
  const token = env.ADMIN_TOKEN?.trim() ?? "";

  // A too-short admin token is treated as not configured rather than accepted.
  return token.length < 8 ? null : token;
}

/**
 * Registers the admin routes.
 * @param context The shared route context.
 * @returns The router.
 */
export function adminRoutes(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.use("/v1/admin/*", async (c, next): Promise<Response> => {
    const configured = adminToken(context.env);

    if (configured === null) {
      return fail(c, 503, "admin_disabled");
    }

    const limited = adminRateLimit(context, `admin:${clientIp(c.req.raw)}`);

    if (limited !== null) {
      return limited;
    }

    const presented = bearerToken(c.req.raw);

    if (presented === null || !constantTimeEqual(presented, configured)) {
      return c.json({ error: "unauthorized" }, 401, {
        "www-authenticate": 'Bearer realm="admin"',
      });
    }

    await next();

    return c.res;
  });

  app.post("/v1/admin/invite", async (c) => {
    const body = await readJson(c, AdminInviteRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const email = normaliseEmail(body.data.email);
    const at = new Date(context.now()).toISOString();

    context.db
      .insert(invites)
      .values({ email, createdBy: "admin", createdAt: at, consumedAt: null })
      .onConflictDoUpdate({
        target: invites.email,
        set: { createdBy: "admin", createdAt: at, consumedAt: null },
      })
      .run();

    // Inviting a previously revoked account re-opens it; its plan and data are untouched.
    context.db
      .update(users)
      .set({ revokedAt: null })
      .where(eq(users.email, email))
      .run();

    return c.json({ invited: email }, 200);
  });

  app.post("/v1/admin/plan", async (c) => {
    const body = await readJson(c, AdminPlanRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const email = normaliseEmail(body.data.email);

    const user = context.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .get();

    if (user === undefined) {
      return fail(c, 404, "unknown_user");
    }

    const updated = setPlan(context.db, {
      userId: user.id,
      kind: body.data.plan,
      nowMs: context.now(),
      by: "admin",
    });

    return updated
      ? c.json({ email, plan: body.data.plan }, 200)
      : fail(c, 404, "unknown_user");
  });

  app.post("/v1/admin/revoke", async (c) => {
    const body = await readJson(c, AdminRevokeRequestSchema);

    if (!body.ok) {
      return body.response;
    }

    const email = normaliseEmail(body.data.email);

    const user = context.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .get();

    if (user === undefined) {
      context.db.delete(invites).where(eq(invites.email, email)).run();

      return c.json({ revoked: false, inviteRemoved: true }, 200);
    }

    context.db
      .update(users)
      .set({ revokedAt: new Date(context.now()).toISOString() })
      .where(eq(users.id, user.id))
      .run();

    revokeUserSessions(context.db, user.id, context.now());

    return c.json({ revoked: true }, 200);
  });

  app.get("/v1/admin/usage", (c) =>
    c.json({ usage: recentUsage(context.db) }, 200),
  );

  app.all("/v1/admin/*", (c) => fail(c, 404, "not_found"));

  return app;
}
