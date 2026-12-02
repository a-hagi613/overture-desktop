/**
 * The AccountDO's router: every account, plan, quota and AI route in one place (`docs/SPEC.md` §15).
 *
 * All account data lives in this Durable Object's SQLite database; the Worker entry only serves the static pages
 * and forwards the dynamic prefixes here. Routes that belong to the phone relay (P14) answer 501 rather than
 * pretending to work.
 */

import { Hono } from "hono";

import { adminRoutes } from "./routes/admin.ts";
import { aiRoutes } from "./routes/ai.ts";
import { desktopAuthRoutes } from "./routes/desktop-auth.ts";
import { meRoutes } from "./routes/me.ts";
import { pairingRoutes } from "./routes/pairing.ts";
import { relayAdmitRoutes } from "./routes/relay.ts";
import { quotaRoutes } from "./routes/quota.ts";
import { crossSiteRefusal } from "./auth/origin.ts";
import { originFor, readAccount, unauthorized } from "./account-context.ts";
import type { AccountContext } from "./account-context.ts";
import type { ServerEnv } from "./env.ts";

/**
 * Builds the AccountDO's application.
 * @param context The database, configuration, clock and limiter.
 * @returns The Hono app the Durable Object serves.
 */
export function createAccountApp(context: AccountContext): Hono<{
  Bindings: ServerEnv;
}> {
  const app = new Hono<{ Bindings: ServerEnv }>();

  app.use("*", async (c, next): Promise<Response> => {
    const refusal = crossSiteRefusal(c.req.raw, originFor(c, context));

    if (refusal !== null) {
      return refusal;
    }

    await next();

    return c.res;
  });

  app.route("/", desktopAuthRoutes(context));
  app.route("/", meRoutes(context));
  app.route("/", quotaRoutes(context));
  app.route("/", aiRoutes(context));
  app.route("/", pairingRoutes(context));
  app.route("/", relayAdmitRoutes(context));
  app.route("/", adminRoutes(context));

  // Push and the relay socket are not built yet. They answer clearly instead of a misleading success.
  for (const path of ["/v1/push", "/v1/push/subscribe"]) {
    app.all(path, async (c) => {
      const account = await readAccount(c, context);

      if (account === null) {
        return unauthorized(c);
      }

      return c.json({ error: "not_implemented" }, 501);
    });
  }

  app.notFound((c) => c.json({ error: "not_found" }, 404));

  app.onError(() =>
    // Never log the request or an error body: either can contain a prompt or a token. The status is the signal.
    Response.json({ error: "internal" }, { status: 500 }),
  );

  return app;
}
