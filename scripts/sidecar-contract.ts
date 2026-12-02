/**
 * The shell ↔ engine sidecar contract, shared by the build script, the shell and the tests.
 *
 * The Tauri shell writes one JSON object to the engine's stdin and closes it, because the engine reads the whole
 * handshake with `Bun.stdin.text()` (`engine/src/config.ts`). The engine then prints one `engine.ready` line with
 * the bound port. Secrets never travel in argv or the environment (`docs/SPEC.md` §4.1).
 */

import { join } from "node:path";

import { z } from "zod";

/** The externalBin name in `tauri.conf.json`, without the target triple. */
export const SIDECAR_NAME = "overture-engine";

/** The engine health route (`docs/SPEC.md` §15). */
export const HEALTH_PATH = "/api/v1/health";

/** The one event line the engine prints after it binds. */
export const ENGINE_READY_EVENT = "engine.ready";

/** Where the build script stages the compiled sidecar, relative to the repository root. */
export const SIDECAR_BINARIES_DIRECTORY = "shell/src-tauri/binaries";

/** The real engine entry the sidecar compiles (`docs/SPEC.md` §4.1). */
export const ENGINE_ENTRY = "engine/src/index.ts";

/** One compiled target: the Tauri triple that names the file and Bun's compile target. */
export interface TargetTriple {
  readonly tauri: string;
  readonly bun: string;
}

/** The four targets `docs/SPEC.md` §5 ships. */
export const BUILTIN_TARGET_TRIPLES = [
  { tauri: "x86_64-pc-windows-msvc", bun: "bun-windows-x64" },
  { tauri: "aarch64-apple-darwin", bun: "bun-darwin-arm64" },
  { tauri: "x86_64-apple-darwin", bun: "bun-darwin-x64" },
  { tauri: "x86_64-unknown-linux-gnu", bun: "bun-linux-x64" },
] as const satisfies readonly TargetTriple[];

/** The platform names the packaging helpers accept. */
export type ShellPlatform = "windows" | "darwin" | "linux";

/** The engine's stdin handshake (`engine/src/config.ts`). */
export interface LaunchPayload {
  readonly apiToken: string;
  readonly dbKey: string;
  readonly dbPath: string;
  readonly port: number;
  readonly parentPid: number;
  readonly version: string;
}

/** The engine's ready line (`engine/src/index.ts`). */
export interface EngineReady {
  readonly event: "engine.ready";
  readonly port: number;
  readonly url: string;
}

/** Shell-owned settings the engine may rewrite for the next launch. */
export interface DesktopSettings {
  readonly keepAwake: boolean;
  readonly startAtLogin: boolean;
}

const TOKEN_PATTERN = /^[0-9a-f]{64}$/u;
const BASE64_KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/u;
const PORT_MAXIMUM = 65_535;

const LaunchPayloadSchema = z
  .object({
    apiToken: z.string().regex(TOKEN_PATTERN),
    dbKey: z.string().regex(BASE64_KEY_PATTERN),
    dbPath: z.string().min(1),
    port: z.number().int().min(0).max(PORT_MAXIMUM),
    parentPid: z.number().int().positive(),
    version: z.string().min(1),
  })
  .strict();

const EngineReadySchema = z
  .object({
    event: z.literal(ENGINE_READY_EVENT),
    port: z.number().int().min(1).max(PORT_MAXIMUM),
    url: z.string().min(1),
  })
  .strict();

const DesktopSettingsSchema = z.object({
  keepAwake: z.boolean().default(true),
  startAtLogin: z.boolean().default(false),
});

const STATUS_LINE_PATTERN = /^HTTP\/1\.[01] (?<status>\d{3})\b/u;

/** The shell's defaults: keep-awake on, autostart off (§4.1). */
export const DESKTOP_SETTINGS_DEFAULTS: DesktopSettings = {
  keepAwake: true,
  startAtLogin: false,
};

/**
 * Finds the Tauri triple of the running host.
 * @param platform `process.platform`.
 * @param arch `process.arch`.
 * @returns The triple the sidecar must be named for.
 */
export function hostTriple(platform: string, arch: string): string {
  if (platform === "win32" && arch === "x64") {
    return "x86_64-pc-windows-msvc";
  }

  if (platform === "darwin" && arch === "arm64") {
    return "aarch64-apple-darwin";
  }

  if (platform === "darwin" && arch === "x64") {
    return "x86_64-apple-darwin";
  }

  if (platform === "linux" && arch === "x64") {
    return "x86_64-unknown-linux-gnu";
  }

  throw new Error(`unsupported build host: ${platform}/${arch}`);
}

/**
 * Maps a Tauri triple to a Bun `--target`.
 * @param tauriTriple The Tauri target triple.
 * @returns The Bun compile target.
 */
export function bunTargetFor(tauriTriple: string): string {
  const target = BUILTIN_TARGET_TRIPLES.find(
    (entry) => entry.tauri === tauriTriple,
  );

  if (target === undefined) {
    throw new Error(`no Bun target for ${tauriTriple}`);
  }

  return target.bun;
}

/**
 * The file name Tauri expects for an external binary of one triple.
 * @param tauriTriple The Tauri target triple.
 * @returns `overture-engine-<triple>` with `.exe` on Windows.
 */
export function sidecarFileName(tauriTriple: string): string {
  const suffix = tauriTriple.includes("windows") ? ".exe" : "";

  return `${SIDECAR_NAME}-${tauriTriple}${suffix}`;
}

/**
 * The repository-relative path the build script writes.
 * @param tauriTriple The Tauri target triple.
 * @returns The staged externalBin path.
 */
export function sidecarBinaryRelativePath(tauriTriple: string): string {
  return `${SIDECAR_BINARIES_DIRECTORY}/${sidecarFileName(tauriTriple)}`;
}

/**
 * Validates the stdin handshake the engine's schema accepts.
 * @param apiToken 32 random bytes as 64 lowercase hex characters.
 * @param dbKey The database master key as canonical base64.
 * @param dbPath Absolute SQLite file path.
 * @param parentPid The shell's process id, so the engine can exit with it.
 * @param port The port to bind; 0 asks the kernel for an ephemeral one.
 * @param version The shell version shown by Health.
 * @returns The validated payload.
 */
export function buildLaunchPayload(
  apiToken: string,
  dbKey: string,
  dbPath: string,
  parentPid: number,
  port = 0,
  version = "0.1.0",
): LaunchPayload {
  return LaunchPayloadSchema.parse({
    apiToken,
    dbKey,
    dbPath,
    parentPid,
    port,
    version,
  });
}

/**
 * Encodes the payload as the one JSON object the shell writes before closing stdin.
 * @param payload A validated payload.
 * @returns The handshake text.
 */
export function encodeLaunchPayload(payload: LaunchPayload): string {
  return JSON.stringify(payload);
}

/**
 * Parses the handshake in a test or tool.
 * @param text The JSON text.
 * @returns The payload, or null when it is not the exact contract.
 */
export function parseLaunchPayload(text: string): LaunchPayload | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const result = LaunchPayloadSchema.safeParse(parsed);

  return result.success ? result.data : null;
}

/**
 * Parses the engine's ready line.
 * @param line One stdout line.
 * @returns The ready event, or null for a log line or a malformed event.
 */
export function parseReadyLine(line: string): EngineReady | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }

  const result = EngineReadySchema.safeParse(parsed);

  return result.success ? result.data : null;
}

/**
 * The loopback health URL for one engine instance.
 * @param port The ephemeral port the engine bound.
 * @returns The health URL.
 */
export function healthUrl(port: number): string {
  return `http://127.0.0.1:${port}${HEALTH_PATH}`;
}

/**
 * Builds the raw HTTP/1.1 health probe the shell sends over a loopback socket.
 * @param port The ephemeral port the engine bound.
 * @param token The one-time bearer token.
 * @returns A complete request with the token only in the Authorization header.
 */
export function healthRequest(port: number, token: string): string {
  if (!TOKEN_PATTERN.test(token)) {
    throw new Error(
      "the health probe token is not 64 lowercase hex characters",
    );
  }

  if (!Number.isInteger(port) || port < 1 || port > PORT_MAXIMUM) {
    throw new Error(`not a loopback port: ${String(port)}`);
  }

  return [
    `GET ${HEALTH_PATH} HTTP/1.1`,
    `Host: 127.0.0.1:${String(port)}`,
    `Authorization: Bearer ${token}`,
    "Accept: application/json",
    "Connection: close",
    "",
    "",
  ].join("\r\n");
}

/**
 * Reads the status code from an HTTP response head.
 * @param head The first bytes of the response.
 * @returns The status code, or null when it is not an HTTP/1.x response.
 */
export function parseStatusLine(head: string): number | null {
  const match = STATUS_LINE_PATTERN.exec(head);
  const status = match?.groups?.status;

  return status === undefined ? null : Number(status);
}

/**
 * Every place the packaged engine may find its bundled migrations, in probe order.
 * @param executablePath `process.execPath` of the sidecar.
 * @param platform The host platform.
 * @returns Candidate directories; the macOS bundle resources are included.
 */
export function migrationsCandidates(
  executablePath: string,
  platform: ShellPlatform,
): string[] {
  const directory = join(executablePath, "..");

  const candidates = [
    join(directory, "drizzle"),
    join(directory, "resources", "drizzle"),
  ];

  if (platform === "darwin") {
    candidates.push(join(directory, "..", "Resources", "drizzle"));
  }

  return candidates;
}

/**
 * Resolves the bundled migrations directory like the compiled engine does.
 * @param executablePath `process.execPath` of the sidecar.
 * @param platform The host platform.
 * @param exists Injected file probe, so the lookup is testable without a bundle.
 * @returns The first existing candidate, or null.
 */
export function findMigrationsDirectory(
  executablePath: string,
  platform: ShellPlatform,
  exists: (candidate: string) => boolean,
): string | null {
  return (
    migrationsCandidates(executablePath, platform).find((candidate) =>
      exists(candidate),
    ) ?? null
  );
}

/**
 * Decodes the shell settings file the engine may rewrite.
 * @param text The file contents, or null when it does not exist yet.
 * @returns The two shell settings, defaulted when the file is missing or invalid.
 */
export function parseDesktopSettings(text: string | null): DesktopSettings {
  if (text === null) {
    return DESKTOP_SETTINGS_DEFAULTS;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return DESKTOP_SETTINGS_DEFAULTS;
  }

  const result = DesktopSettingsSchema.safeParse(parsed);

  return result.success ? result.data : DESKTOP_SETTINGS_DEFAULTS;
}

/**
 * Formats random bytes as the lowercase hex the bearer token uses.
 * @param bytes The random bytes.
 * @returns Two hex characters per byte.
 */
export function formatToken(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
