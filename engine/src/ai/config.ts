/**
 * Where AI calls may go (`docs/SPEC.md` §11.3).
 *
 * Normal operation is the server pass-through: the Worker holds the Anthropic key and applies the plan's monthly
 * budget. A development machine may call Anthropic directly, but only when an explicit switch and a key are both
 * set and the build is not production. One env var alone therefore changes nothing, and a packaged build (which
 * sets neither) always goes through the server.
 */

import { createAiClient } from "./client.ts";
import type { AiClient, AiClientOptions, AiSend } from "./client.ts";
import {
  DEFAULT_AI_DAILY_CALL_LIMIT,
  DEFAULT_AI_MONTHLY_COST_MICROS,
} from "./ledger.ts";
import type { AiCallBudget, AiCallLimits } from "./ledger.ts";

/** The variable that holds a development Anthropic key. Never set on a user's machine. */
export const AI_DIRECT_KEY_ENV = "OVERTURE_ANTHROPIC_API_KEY";

/** The variable that turns direct Anthropic calls on. Without it, the key is ignored. */
export const AI_DIRECT_SWITCH_ENV = "OVERTURE_AI_DIRECT_ANTHROPIC";

/** A development-only override for the daily call cap; ignored in a production build. */
export const AI_DAILY_CALL_LIMIT_ENV = "OVERTURE_AI_DAILY_CALL_LIMIT";

/** A development-only override for the monthly estimated cost cap, in micros. */
export const AI_MONTHLY_COST_MICROS_ENV = "OVERTURE_AI_MONTHLY_COST_MICROS";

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
  /** The local testing cap, when the engine has a persisted counter to enforce it. */
  budget?: AiCallBudget;
}

/**
 * Builds the AI client for a configuration, so nothing else has to know which transport is in use.
 * @param setup The configuration, the transport, the server origin, the device token and the local cap.
 * @returns The engine's AI client.
 */
export function aiClientFromConfig(setup: AiClientSetup): AiClient {
  const options: AiClientOptions = {
    direct:
      setup.config.kind === "direct" ? { apiKey: setup.config.apiKey } : null,
    deviceToken: setup.deviceToken,
    send: setup.send,
    serverUrl: setup.serverUrl,
  };

  if (setup.budget !== undefined) {
    options.budget = setup.budget;
  }

  return createAiClient(options);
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

/**
 * Reads a whole number of zero or more, or null when the value is missing or malformed.
 * @param value The environment value.
 * @returns The non-negative integer, or null.
 */
function wholeNumber(value: string | undefined): number | null {
  const trimmed = value?.trim() ?? "";

  if (trimmed === "") {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Reads the local testing caps (`issue #65`).
 *
 * The defaults are the hard limits: 40 calls a day and $3.00 of estimated spend a month. A development or test run
 * may lower them with the two override variables so a test can prove a cap stops calls; a production build always
 * uses the defaults and ignores the overrides.
 * @param env The process environment, passed in so no test depends on the machine it runs on.
 * @returns The daily call cap and the monthly cost cap in micros.
 */
export function aiLimitsFromEnvironment(env: AiEnvironment): AiCallLimits {
  if (env["NODE_ENV"] === "production") {
    return {
      dailyCalls: DEFAULT_AI_DAILY_CALL_LIMIT,
      monthlyCostMicros: DEFAULT_AI_MONTHLY_COST_MICROS,
    };
  }

  return {
    dailyCalls:
      wholeNumber(env[AI_DAILY_CALL_LIMIT_ENV]) ?? DEFAULT_AI_DAILY_CALL_LIMIT,
    monthlyCostMicros:
      wholeNumber(env[AI_MONTHLY_COST_MICROS_ENV]) ??
      DEFAULT_AI_MONTHLY_COST_MICROS,
  };
}
