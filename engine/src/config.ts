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
  /**
   * Whether the shell is a packaged release build (`cfg!(not(debug_assertions))`). Only such a build may submit
   * to a real ATS host; every development build and CI run is limited to fixture hosts (`§2` rule 8, `§20`).
   * The engine run directly from source defaults to false, so forgetting the flag fails safe.
   */
  packaged: z.boolean().default(false),
  /** The shell's process id; defaults to the real parent. */
  parentPid: z.number().int().positive().optional(),
  /**
   * True when the shell lost the OS-keychain key and started the engine with a temporary one so the user can
   * import a recovery file. The engine must not seal user rows under that temporary key (`§14.1`).
   */
  recoveryMode: z.boolean().default(false),
  /** Where NDJSON logs live; defaults to `logs` beside the database. */
  logsDir: z.string().min(1).optional(),
  /**
   * The Overture account server (`PUBLIC_ORIGIN`) the engine signs in against and proxies `/v1/me` to. The shell
   * always passes the build's value; `wrangler dev`'s origin is the development default (`docs/SPEC.md` §4.2).
   */
  serverOrigin: z.url().default("http://127.0.0.1:8787"),
});

export type StartupConfig = z.infer<typeof StartupConfigSchema>;

/** Where FreeHire lives in production (`docs/SPEC.md` §7.1). The only value a normal run uses. */
export const FREEHIRE_DEFAULT_BASE_URL = "https://freehire.me";

/** Turns on the loopback FreeHire stand-in the end-to-end specs serve. Never set on a user's machine. */
export const E2E_FIXTURE_SWITCH_ENV = "OVERTURE_E2E_FIXTURE_SERVICES";

/** The FreeHire switch keeps its old name for the source client and its tests. */
export const FREEHIRE_FIXTURE_SWITCH_ENV = E2E_FIXTURE_SWITCH_ENV;

/** The loopback origin the fixture switch may redirect FreeHire reads to. */
export const FREEHIRE_FIXTURE_ORIGIN_ENV = "OVERTURE_FREEHIRE_BASE_URL";

/** The environment as the process boundary read it, so this module stays pure and testable. */
export type ServiceEnvironment = Readonly<Record<string, string | undefined>>;

/**
 * Reads where FreeHire reads go. A normal run always talks to the real service; an end-to-end run may point the
 * same client at a local fixture, and only at a loopback address, so a stray environment variable can never send
 * a person's search to another host.
 * @param env The process environment.
 * @returns The FreeHire origin.
 */
export function freehireBaseUrlFromEnvironment(
  env: ServiceEnvironment,
): string {
  if ((env[FREEHIRE_FIXTURE_SWITCH_ENV] ?? "").trim() !== "1") {
    return FREEHIRE_DEFAULT_BASE_URL;
  }

  const configured = (env[FREEHIRE_FIXTURE_ORIGIN_ENV] ?? "").trim();

  if (configured === "") {
    return FREEHIRE_DEFAULT_BASE_URL;
  }

  try {
    const url = new URL(configured);

    return url.hostname === "127.0.0.1" || url.hostname === "::1"
      ? url.origin
      : FREEHIRE_DEFAULT_BASE_URL;
  } catch {
    return FREEHIRE_DEFAULT_BASE_URL;
  }
}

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
