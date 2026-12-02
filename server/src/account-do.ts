/**
 * `AccountDO`: one SQLite Durable Object holding accounts, sessions, invites, plans, quota claims, AI counts, push
 * subscriptions and relay pairings — the eight tables of `docs/SPEC.md` §14.2 and nothing else.
 *
 * Migrations run once inside `blockConcurrencyWhile`, so the first request can never observe a half-created schema.
 * The database handle and router are built there too; every later request reuses them.
 */

import type { Hono } from "hono";

import { createAccountApp } from "./app.ts";
import { createRateLimiter } from "./auth/rate-limit.ts";
import { migrateDatabase, openDatabase } from "./db.ts";
import type { ServerEnv } from "./env.ts";
import type { DurableObjectState } from "./types.ts";

export class AccountDO {
  private app: Hono<{ Bindings: ServerEnv }> | null = null;
  private readonly ready: Promise<void>;
  private readonly env: ServerEnv;

  constructor(state: DurableObjectState, env: ServerEnv) {
    this.env = env;
    this.ready = state.blockConcurrencyWhile(async () => {
      const db = openDatabase(state.storage);

      await migrateDatabase(db);

      const limiter = createRateLimiter();

      this.app = createAccountApp({
        env,
        db,
        limiter,
        now: () => Date.now(),
      });
    });
  }

  /**
   * Serves one request after the schema and router are ready.
   * @param request The forwarded request.
   * @returns The response.
   */
  async fetch(request: Request): Promise<Response> {
    await this.ready;

    if (this.app === null) {
      return Response.json({ error: "internal" }, { status: 500 });
    }

    return await this.app.fetch(request, this.env);
  }
}
