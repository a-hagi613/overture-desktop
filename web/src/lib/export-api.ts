/**
 * Account export state for the copied Account screen.
 *
 * The engine has no account-export route: it holds a diagnostics bundle, which is a redacted support file and not
 * the user's data export. This adapter therefore reports the honest empty state and refuses to start or download an
 * export instead of promising an archive the desktop cannot produce.
 */

import { z } from "zod";

const exportStateSchema = z.object({
  downloadUrl: z.string().nullable(),
  expiresAt: z.number().nullable(),
  id: z.string().nullable(),
  readyAt: z.number().nullable(),
  requestedAt: z.number().nullable(),
  status: z.enum(["none", "preparing", "ready", "expired", "failed"]),
});

const exportRequestSchema = exportStateSchema.extend({ replaced: z.boolean() });

export type AccountExportState = z.infer<typeof exportStateSchema>;

export type AccountExportRequest = z.infer<typeof exportRequestSchema>;

/** The one state the desktop can honestly report. */
export const NO_EXPORT_STATE: AccountExportState = {
  downloadUrl: null,
  expiresAt: null,
  id: null,
  readyAt: null,
  requestedAt: null,
  status: "none",
};

/**
 * @returns The empty export state; the engine has no export route.
 */
export async function fetchExportState(): Promise<AccountExportState> {
  await Promise.resolve();

  return exportStateSchema.parse(NO_EXPORT_STATE);
}

/**
 * Refuses: the engine cannot build an account export. The screen shows its failure toast.
 * @returns Never.
 */
export async function requestExport(): Promise<AccountExportRequest> {
  await Promise.resolve();

  throw new Error("The engine has no account-export route.");
}

/**
 * Refuses: there is no archive to decrypt or save.
 * @param _downloadUrl Unused.
 * @returns Never.
 */
export async function downloadExport(_downloadUrl: string): Promise<never> {
  await Promise.resolve();

  throw new Error("The engine has no account-export route.");
}
