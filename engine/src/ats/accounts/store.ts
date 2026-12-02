/**
 * The tenant accounts Workday and SuccessFactors ask for (`docs/SPEC.md` §12.1, §14.1).
 *
 * A Workday or SuccessFactors tenant may require a candidate account before its application form: email = the
 * user's email, password = a generated 16-character string. The password is sealed per value (AES-256-GCM, row
 * id as AAD) exactly like every other 🔒 column, so a database restore recovers the account instead of locking
 * the user out, and no copy of it is ever written to a log, an event or a diagnostics bundle.
 */

import { eq } from "drizzle-orm";

import type { Ats } from "@overture/shared/ats";
import { atsAccounts } from "@overture/shared/db/desktop-schema";

import type { Vault } from "../../db/crypto.ts";
import type { EngineDatabase } from "../../db/open.ts";
import type { Clock } from "../../core/clock.ts";

/** The families whose tenants ask for an account. */
export const ACCOUNT_FAMILIES = ["workday", "successfactors"] as const;

export type AccountFamily = (typeof ACCOUNT_FAMILIES)[number];

/**
 * Whether a family's tenants ask for an account.
 *
 * @param ats A family from a job row.
 * @returns True for Workday and SuccessFactors.
 */
export function isAccountFamily(ats: Ats): ats is AccountFamily {
  return ACCOUNT_FAMILIES.some((family) => family === ats);
}

/** One stored account, without its password. */
export interface AtsAccount {
  id: string;
  ats: AccountFamily;
  tenant: string;
  email: string;
  createdAt: string;
  lastLoginAt: string | null;
}

/**
 * The row id an account for one tenant is sealed under; it is also the AAD.
 *
 * @param ats The family.
 * @param tenant The tenant or career-site key.
 * @returns The row id, for example `workday:sampleco`.
 */
export function accountRowId(ats: AccountFamily, tenant: string) {
  return `${ats}:${tenant}`;
}

/** The account store the executor and the sign-in flow share. */
export interface AtsAccountStore {
  /** Stores (or replaces) the generated password for one tenant and returns the account without it. */
  put: (input: {
    ats: AccountFamily;
    tenant: string;
    email: string;
    password: string;
  }) => AtsAccount;
  /** The account for one tenant, without the password. */
  get: (ats: AccountFamily, tenant: string) => AtsAccount | null;
  /** Every stored account, without passwords, newest first. */
  list: () => AtsAccount[];
  /** Opens the stored password for one tenant, or null when no account is stored. */
  passwordFor: (ats: AccountFamily, tenant: string) => string | null;
  /** Records a successful sign-in. */
  markLogin: (ats: AccountFamily, tenant: string) => AtsAccount | null;
  /** Forgets one tenant's account (the user asked, or a tenant said the account is gone). */
  remove: (ats: AccountFamily, tenant: string) => boolean;
}

const TABLE = "ats_accounts";

const toAccount = (
  row: {
    id: string;
    ats: string;
    tenant: string;
    email: string;
    createdAt: string;
    lastLoginAt: string | null;
  },
  vault: Vault,
): AtsAccount => ({
  ats: row.ats === "successfactors" ? "successfactors" : "workday",
  createdAt: row.createdAt,
  email: vault.openIfSealed(TABLE, row.id, row.email),
  id: row.id,
  lastLoginAt: row.lastLoginAt,
  tenant: row.tenant,
});

/**
 * Builds the account store.
 *
 * @param dependencies The database, the vault and the clock.
 * @returns The store.
 */
export function createAtsAccountStore(dependencies: {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
}): AtsAccountStore {
  const { database, vault, clock } = dependencies;

  return {
    get: (ats, tenant) => {
      const row = database.db
        .select()
        .from(atsAccounts)
        .where(eq(atsAccounts.id, accountRowId(ats, tenant)))
        .get();

      return row === undefined ? null : toAccount(row, vault);
    },
    list: () =>
      database.db
        .select()
        .from(atsAccounts)
        .all()
        .map((row) => toAccount(row, vault)),
    markLogin: (ats, tenant) => {
      const id = accountRowId(ats, tenant);

      const [row] = database.db
        .update(atsAccounts)
        .set({ lastLoginAt: clock.now().toISOString() })
        .where(eq(atsAccounts.id, id))
        .returning()
        .all();

      return row === undefined ? null : toAccount(row, vault);
    },
    passwordFor: (ats, tenant) => {
      const row = database.db
        .select()
        .from(atsAccounts)
        .where(eq(atsAccounts.id, accountRowId(ats, tenant)))
        .get();

      return row === undefined ? null : vault.open(TABLE, row.id, row.password);
    },
    put: (input) => {
      const id = accountRowId(input.ats, input.tenant);

      const values = {
        ats: input.ats,
        createdAt: clock.now().toISOString(),
        email: vault.seal(TABLE, id, input.email),
        id,
        lastLoginAt: null,
        password: vault.seal(TABLE, id, input.password),
        tenant: input.tenant,
      };

      const row = database.db
        .insert(atsAccounts)
        .values(values)
        .onConflictDoUpdate({
          set: { email: values.email, password: values.password },
          target: atsAccounts.id,
        })
        .returning()
        .get();

      return toAccount(row, vault);
    },
    remove: (ats, tenant) => {
      const removed = database.db
        .delete(atsAccounts)
        .where(eq(atsAccounts.id, accountRowId(ats, tenant)))
        .returning()
        .all();

      return removed.length > 0;
    },
  };
}
