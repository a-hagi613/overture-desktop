import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { getTableConfig } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { SERVER_TABLES } from "@overture/shared/db/server-schema";
import { bundledMigrations } from "@overture/server/generated-migrations";

const root = join(import.meta.dir, "..", "..");
const server = join(root, "server");

const BindingSchema = z.object({
  name: z.string(),
  class_name: z.string(),
});

const WranglerSchema = z
  .object({
    $schema: z.string().optional(),
    name: z.string(),
    main: z.string(),
    compatibility_date: z.string(),
    compatibility_flags: z.array(z.string()).optional(),
    workers_dev: z.boolean().optional(),
    minify: z.boolean().optional(),
    observability: z.record(z.string(), z.unknown()).optional(),
    vars: z.record(z.string(), z.string()).optional(),
    durable_objects: z.object({ bindings: z.array(BindingSchema) }).optional(),
    migrations: z
      .array(
        z.object({
          tag: z.string(),
          new_sqlite_classes: z.array(z.string()).optional(),
        }),
      )
      .optional(),
  })
  .loose();

const JournalSchema = z.object({
  entries: z.array(
    z.object({
      idx: z.number().int().nonnegative(),
      tag: z.string(),
    }),
  ),
});

function readWranglerConfig(): z.infer<typeof WranglerSchema> {
  const value: unknown = Bun.JSONC.parse(
    readFileSync(join(server, "wrangler.jsonc"), "utf8"),
  );

  return WranglerSchema.parse(value);
}

function migrationSqlFiles(): { key: string; sql: string }[] {
  const journal = JournalSchema.parse(
    JSON.parse(
      readFileSync(join(server, "drizzle", "meta/_journal.json"), "utf8"),
    ),
  );

  return journal.entries.map((entry) => ({
    key: `m${String(entry.idx).padStart(4, "0")}`,
    sql: readFileSync(join(server, "drizzle", `${entry.tag}.sql`), "utf8"),
  }));
}

describe("§4.2 the overture-next Worker configuration", () => {
  const config = readWranglerConfig();

  test("is the overture-next Worker and never the live Overture deployment", () => {
    expect(config.name).toBe("overture-next");
    expect(config.main).toBe("src/index.ts");
    expect(JSON.stringify(config)).not.toContain("tryoverture.com");
  });

  test("binds only the two Durable Objects the spec allows", () => {
    expect(config.durable_objects?.bindings).toEqual([
      { name: "ACCOUNT", class_name: "AccountDO" },
      { name: "RELAY", class_name: "RelayDO" },
    ]);
    expect(config.migrations).toEqual([
      {
        tag: "v1",
        new_sqlite_classes: ["AccountDO", "RelayDO"],
      },
    ]);
  });

  test("keeps inside the Workers Paid included allowances", () => {
    const allowed = new Set([
      "$schema",
      "name",
      "main",
      "compatibility_date",
      "compatibility_flags",
      "workers_dev",
      "minify",
      "observability",
      "vars",
      "assets",
      "durable_objects",
      "migrations",
    ]);

    for (const key of Object.keys(config)) {
      expect(allowed.has(key)).toBe(true);
    }

    for (const forbidden of [
      "containers",
      "browser",
      "queues",
      "d1_databases",
      "kv_namespaces",
      "ai",
      "vectorize",
      "hyperdrive",
      "r2_buckets",
      "services",
      "routes",
      "triggers",
    ]) {
      expect(Object.hasOwn(config, forbidden)).toBe(false);
    }
  });

  test("PUBLIC_ORIGIN is a variable, not a hard-coded production domain", () => {
    expect(config.vars?.PUBLIC_ORIGIN).toBe("http://127.0.0.1:8787");
  });

  test("caps the pass-through AI budget for testing at three US dollars", () => {
    expect(config.vars?.AI_MONTHLY_BUDGET_MICROS).toBe("3000000");
  });
});

describe("§14.2 the AccountDO stores exactly the billing tables", () => {
  test("the shared schema lists the eight §14.2 tables plus the Stripe event log", () => {
    expect(
      SERVER_TABLES.map((table) => getTableConfig(table).name).toSorted(),
    ).toEqual([
      "ai_usage",
      "invites",
      "pairings",
      "plans",
      "push_subscriptions",
      "quota_claims",
      "sessions",
      "stripe_events",
      "users",
    ]);
  });

  test("every migration is bundled for the Worker and creates no other table", () => {
    const sqlFiles = migrationSqlFiles();

    expect(sqlFiles.length).toBeGreaterThan(0);

    const bundled = new Map(Object.entries(bundledMigrations.migrations));

    for (const file of sqlFiles) {
      expect(bundled.get(file.key)).toBe(file.sql);
    }

    const created = new Set<string>();

    for (const file of sqlFiles) {
      for (const match of file.sql.matchAll(
        /CREATE TABLE `(?<name>[a-z_]+)`/gu,
      )) {
        const name = match.groups?.name;

        if (name !== undefined) {
          created.add(name);
        }
      }
    }

    expect([...created].toSorted()).toEqual(
      SERVER_TABLES.map((table) => getTableConfig(table).name).toSorted(),
    );
  });
});

describe("§20 the deploy workflow", () => {
  const workflow = readFileSync(
    join(root, ".github", "workflows", "server-deploy.yml"),
    "utf8",
  );

  test("deploys on main changes that affect the Worker or the phone app, or on demand", () => {
    expect(workflow).toContain("branches: [main]");
    expect(workflow).toContain('- "server/**"');
    expect(workflow).toContain('- "web/phone/**"');
    expect(workflow).toContain('- "web/src/phone/**"');
    expect(workflow).toContain('- "web/vite.phone.config.ts"');
    expect(workflow).toContain('- "shared/**"');
    expect(workflow).toContain('- "package.json"');
    expect(workflow).toContain('- "bun.lock"');
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("wrangler deploy");
  });

  test("targets overture-next only and refuses the live domain", () => {
    expect(workflow).toContain('"name": "overture-next"');
    expect(workflow).toContain("--config wrangler.jsonc");
    expect(workflow).toContain(
      String.raw`grep -qi 'tryoverture\.com' wrangler.jsonc`,
    );
    expect(workflow).toContain(
      'echo "::error::server/wrangler.jsonc must not reference the live Overture domain"',
    );
    expect(workflow.match(/wrangler deploy/gu)?.length).toBe(1);
  });

  test("skips cleanly until every secret and the public origin are configured", () => {
    for (const name of [
      "CLOUDFLARE_API_TOKEN",
      "CLOUDFLARE_ACCOUNT_ID",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "ANTHROPIC_API_KEY",
      "BETTER_AUTH_SECRET",
      "ADMIN_TOKEN",
      "PUBLIC_ORIGIN",
      "STRIPE_SECRET_KEY",
      "STRIPE_PUBLISHABLE_KEY",
      "STRIPE_PRICE_WEEK",
      "STRIPE_PRICE_MONTH",
      "STRIPE_WEBHOOK_SECRET",
      "VAPID_PUBLIC_KEY",
      "VAPID_PRIVATE_KEY",
      "VAPID_SUBJECT",
    ]) {
      expect(workflow).toContain(name);
    }

    expect(workflow).toContain("configured=false");
    expect(workflow).toContain("configured == 'true'");
  });

  test("publishes the VAPID keys in the supported binding types, without a name clash", () => {
    // The public key and subject are Worker variables; the private key is a secret. A secret with the same name as
    // a variable fails the deploy (Cloudflare code 10053), so the public key must never be `secret put`.
    expect(workflow).toContain('--var "VAPID_PUBLIC_KEY:');
    expect(workflow).toContain('--var "VAPID_SUBJECT:');
    expect(workflow).toContain("put VAPID_PRIVATE_KEY");
    expect(workflow).not.toContain("put VAPID_PUBLIC_KEY");
    expect(workflow).not.toContain("secret put VAPID_PUBLIC_KEY");
  });
});
