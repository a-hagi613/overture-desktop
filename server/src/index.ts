/**
 * `@overture/server` — the `overture-next` Cloudflare Worker (`docs/SPEC.md` §4.2).
 *
 * The Worker serves the static landing/download pages itself and forwards `/desktop/*`, `/sign-in`, `/account*`,
 * `/api/auth/*` and `/v1/*` to the single `AccountDO`, which owns every row of §14.2 and every Google sign-in.
 * Nothing here knows about job data or prompts.
 */

import { Hono } from "hono";

import { appPlaceholderPage, downloadPage, landingPage } from "./pages.ts";
import { hardenResponse } from "./security.ts";
import type { ServerEnv } from "./env.ts";

export { AccountDO } from "./account-do.ts";

export { RelayDO } from "./relay-do.ts";

const app = new Hono<{ Bindings: ServerEnv }>();

app.get("/", (c) => c.html(landingPage()));

app.get("/download", (c) => c.html(downloadPage()));

app.get("/app", (c) => c.html(appPlaceholderPage()));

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

    return hardenResponse(response, request);
  },
};

export default worker;
