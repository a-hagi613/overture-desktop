/**
 * The startup handshake between the Tauri shell and the engine (`docs/SPEC.md` §4.1).
 *
 * The shell writes one JSON object to the engine's stdin: a random port, a one-time API token, the database key
 * from the OS keychain and the database path. Nothing secret is passed on a command line, where another process
 * could read it.
 */

import { z } from "zod";

/** The stdin object the shell sends once, before the engine listens. */
export const StartupConfigSchema = z.object({
  /** The one-time bearer token every request must carry. */
  apiToken: z.string().min(32),
  /** The base64 32-byte database key from the OS keychain. */
  dbKey: z.string().min(1),
  /** The database file path the user chose. */
  dbPath: z.string().min(1),
  /** The port to bind; 0 lets the kernel choose. */
  port: z.number().int().min(0).max(65_535).default(0),
  /** The shell origins allowed to call the engine, beyond the engine's own origin. */
  shellOrigins: z.array(z.url()).default([]),
  /** The user's time zone; the machine's is used when omitted. */
  timeZone: z.string().min(1).optional(),
  /** The engine version shown by Health. */
  version: z.string().min(1).default("0.1.0"),
  /** The shell's process id; defaults to the real parent. */
  parentPid: z.number().int().positive().optional(),
  /** Where NDJSON logs live; defaults to `logs` beside the database. */
  logsDir: z.string().min(1).optional(),
});

export type StartupConfig = z.infer<typeof StartupConfigSchema>;

/**
 * Parses the shell's stdin handshake.
 * @param text The JSON text.
 * @returns The validated configuration.
 * @throws {Error} When the handshake is missing or malformed.
 */
export function parseStartupConfig(text: string): StartupConfig {
  const parsed = StartupConfigSchema.safeParse(JSON.parse(text));

  if (!parsed.success) {
    throw new Error(
      `the engine startup handshake is malformed: ${parsed.error.message}`,
    );
  }

  return parsed.data;
}
