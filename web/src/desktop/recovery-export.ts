import { RecoveryExportResponseSchema } from "@overture/shared";

import type { EngineClient } from "../lib/engine-client.ts";

/** The shortest passphrase the engine accepts (`shared/src/api.ts`). */
export const MIN_RECOVERY_PASSPHRASE = 12;

/** What the export form knows about the two typed passphrases. */
export interface RecoveryFormState {
  /** The two passphrases differ. */
  readonly mismatch: boolean;
  /** Both checks pass and no save is running. */
  readonly ready: boolean;
  /** The first passphrase is shorter than the engine's minimum. */
  readonly tooShort: boolean;
}

/**
 * Validates the export form before the engine is asked.
 * @param passphrase The first passphrase typed.
 * @param confirmation The second passphrase typed.
 * @param saving Whether a save is already running.
 * @returns Whether the form may submit.
 */
export function recoveryFormState(
  passphrase: string,
  confirmation: string,
  saving = false,
): RecoveryFormState {
  const tooShort = passphrase.length < MIN_RECOVERY_PASSPHRASE;
  const mismatch = passphrase !== confirmation;

  return { mismatch, ready: !tooShort && !mismatch && !saving, tooShort };
}

/**
 * Writes the encrypted key to a recovery file through the engine's export route (`docs/SPEC.md` §14.1).
 * @param client The engine client to call.
 * @param passphrase The passphrase that encrypts the file.
 * @returns Where the engine wrote the file.
 */
export async function exportRecoveryFile(
  client: EngineClient,
  passphrase: string,
): Promise<{ path: string }> {
  return await client.request(
    "POST",
    "/api/v1/recovery/export",
    RecoveryExportResponseSchema,
    { body: { passphrase } },
  );
}
