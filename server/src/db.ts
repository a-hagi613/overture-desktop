/**
 * Opens the AccountDO's SQLite database with the one shared schema and runs its bundled migrations once.
 *
 * Drizzle's Durable Object driver is synchronous, which is exactly what the storage guarantees; the Durable
 * Object is single-threaded and `transactionSync` makes each claim atomic.
 */

import { drizzle } from "drizzle-orm/durable-sqlite";
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import { migrate } from "drizzle-orm/durable-sqlite/migrator";

import {
  aiUsage,
  invites,
  pairings,
  plans,
  pushSubscriptions,
  quotaClaims,
  sessions,
  stripeEvents,
  users,
} from "@overture/shared/db/server-schema";

import { bundledMigrations } from "./generated-migrations.ts";
import type { DurableObjectStorage } from "./types.ts";

const schema = {
  users,
  sessions,
  invites,
  plans,
  quotaClaims,
  aiUsage,
  pushSubscriptions,
  pairings,
  stripeEvents,
};

export type ServerDb = DrizzleSqliteDODatabase<typeof schema>;

/**
 * Wraps the Durable Object's SQLite storage.
 * @param storage The Durable Object storage binding.
 * @returns The typed database.
 */
export function openDatabase(storage: DurableObjectStorage): ServerDb {
  return drizzle(storage, { schema });
}

/**
 * Applies every bundled migration. Safe to call on every start: the migrator records what it already ran.
 * @param db The database to migrate.
 */
export async function migrateDatabase(db: ServerDb): Promise<void> {
  await migrate(db, bundledMigrations);
}
