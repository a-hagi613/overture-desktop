/**
 * `@overture/server` — the `overture-next` Cloudflare Worker (`docs/SPEC.md` §4.2).
 *
 * The Worker serves the static landing/download pages itself and forwards `/desktop/*`, `/sign-in`, `/account*`,
 * `/api/auth/*` and `/v1/*` to the single `AccountDO`, which owns every row of §14.2 and every Google sign-in.
 * Nothing here knows about job data or prompts.
 */

import { Hono } from "hono";

import { PushConfigResponseSchema } from "@overture/shared/server-api";

import { RelayAdmitResponseSchema } from "./routes/relay.ts";
import { downloadPage, landingPage } from "./pages.ts";
import { servePhoneApp } from "./phone-app.ts";
import { hardenResponse } from "./security.ts";
import type { ServerEnv } from "./env.ts";

export { AccountDO } from "./account-do.ts";

export { RelayDO } from "./relay-do.ts";

const app = new Hono<{ Bindings: ServerEnv }>();

app.get("/", (c) => c.html(landingPage()));

app.get("/download", (c) => c.html(downloadPage()));

/** The phone app's public VAPID key (`docs/SPEC.md` §13). Public by design, so it needs no session. */
app.get("/v1/push/config", (c) =>
  c.json(
    PushConfigResponseSchema.parse({
      publicKey: c.env.VAPID_PUBLIC_KEY || null,
    }),
  ),
);

/** The built phone PWA, under `/app` only (`docs/SPEC.md` §4.3). Registered before `/v1/*` and the account pages. */
app.get("/app", async (c) => servePhoneApp(c.req.raw, c.env.ASSETS));

app.get("/app/*", async (c) => servePhoneApp(c.req.raw, c.env.ASSETS));

/** Headers the admission check needs; everything else from the client stays out of the AccountDO request. */
const ADMISSION_HEADERS = [
  "authorization",
  "cookie",
  "origin",
  "referer",
  "sec-fetch-site",
] as const;

app.get("/v1/relay", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    return c.json({ error: "upgrade_required" }, 426);
  }

  const url = new URL(c.req.url);
  const relayId = url.searchParams.get("relayId") ?? "";
  const role = url.searchParams.get("role") ?? "";
  const admitHeaders = new Headers({ "content-type": "application/json" });

  for (const name of ADMISSION_HEADERS) {
    const value = c.req.header(name);

    if (value !== undefined) {
      admitHeaders.set(name, value);
    }
  }

  const account = c.env.ACCOUNT.get(c.env.ACCOUNT.idFromName("primary"));

  const admitted = await account.fetch(
    new Request("https://account.internal/internal/relay-admit", {
      method: "POST",
      headers: admitHeaders,
      body: JSON.stringify({ relayId, role }),
    }),
  );

  if (!admitted.ok) {
    return hardenResponse(admitted, c.req.raw);
  }

  const { userId } = RelayAdmitResponseSchema.parse(await admitted.json());
  const relay = c.env.RELAY.get(c.env.RELAY.idFromName(userId));

  return relay.fetch(
    new Request("https://relay.internal/socket", {
      headers: {
        upgrade: "websocket",
        "x-relay-role": role,
        "x-relay-id": relayId,
      },
    }),
  );
});

for (const prefix of [
  "/desktop/*",
  "/sign-in",
  "/account",
  "/account/*",
  "/api/auth/*",
  "/v1/*",
]) {
  app.all(prefix, async (c) =>
    c.env.ACCOUNT.get(c.env.ACCOUNT.idFromName("primary")).fetch(c.req.raw),
  );
}

app.notFound((c) => c.json({ error: "not_found" }, 404));

const worker = {
  async fetch(request: Request, env: ServerEnv): Promise<Response> {
    const response = await app.fetch(request, env);

    // A 101 carries the WebSocket itself; rebuilding it would drop the socket, so it passes through untouched.
    if (response.status === 101) {
      return response;
    }

    return hardenResponse(response, request);
  },
};

export default worker;
