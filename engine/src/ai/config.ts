/**
 * Where AI calls may go (`docs/SPEC.md` §11.3).
 *
 * Normal operation is the server pass-through: the Worker holds the Anthropic key and applies the plan's monthly
 * budget. A development machine may call Anthropic directly, but only when an explicit switch and a key are both
 * set and the build is not production. One env var alone therefore changes nothing, and a packaged build (which
 * sets neither) always goes through the server.
 */

import { createAiClient } from "./client.ts";
import type { AiClient, AiSend } from "./client.ts";

/** The variable that holds a development Anthropic key. Never set on a user's machine. */
export const AI_DIRECT_KEY_ENV = "OVERTURE_ANTHROPIC_API_KEY";

/** The variable that turns direct Anthropic calls on. Without it, the key is ignored. */
export const AI_DIRECT_SWITCH_ENV = "OVERTURE_AI_DIRECT_ANTHROPIC";

/** Where the engine sends its AI calls. */
export type AiEnvironmentConfig =
  { kind: "server" } | { kind: "direct"; apiKey: string };

/** The environment as the process boundary read it, so this module stays pure and testable. */
export type AiEnvironment = Readonly<Record<string, string | undefined>>;

function switchedOn(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

/** Everything needed to build the engine's client from a configuration. */
export interface AiClientSetup {
  config: AiEnvironmentConfig;
  send: AiSend;
  serverUrl: string;
  deviceToken: () => string | null;
}

/**
 * Builds the AI client for a configuration, so nothing else has to know which transport is in use.
 * @param setup The configuration, the transport, the server origin and the device token.
 * @returns The engine's AI client.
 */
export function aiClientFromConfig(setup: AiClientSetup): AiClient {
  return createAiClient({
    send: setup.send,
    serverUrl: setup.serverUrl,
    deviceToken: setup.deviceToken,
    direct:
      setup.config.kind === "direct" ? { apiKey: setup.config.apiKey } : null,
  });
}

/**
 * Reads the process environment once, at the engine boundary.
 *
 * The engine entry passes the result to `aiConfigFromEnvironment`; nothing else in prep or ai touches the
 * environment, so a test never depends on the machine it runs on.
 * @returns The process environment as the configuration readers expect it.
 */
export function bunEnvironment(): AiEnvironment {
  return Bun.env;
}

/**
 * Reads the AI transport configuration out of the environment.
 * @param env The process environment, passed in so no module reads the clock or `process` behind a caller's back.
 * @returns The direct key when development access is explicitly enabled, otherwise the server pass-through.
 */
export function aiConfigFromEnvironment(
  env: AiEnvironment,
): AiEnvironmentConfig {
  const key = env[AI_DIRECT_KEY_ENV]?.trim() ?? "";
  const enabled = switchedOn(env[AI_DIRECT_SWITCH_ENV]?.trim());
  const production = env["NODE_ENV"] === "production";

  return enabled && key !== "" && !production
    ? { kind: "direct", apiKey: key }
    : { kind: "server" };
}
