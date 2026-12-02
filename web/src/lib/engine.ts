import { z } from "zod";

import { createEngineClient } from "./engine-client.ts";
import type { EngineClient } from "./engine-client.ts";

/** Where the desktop UI finds its engine and server. The shell injects these; development uses loopback defaults. */
export interface OvertureConfig {
  engineBaseUrl: string;
  engineToken: string;
  serverOrigin: string;
  serverToken: string;
}

const DEFAULT_CONFIG: OvertureConfig = {
  engineBaseUrl: "http://127.0.0.1:4777",
  engineToken: "",
  serverOrigin: "http://127.0.0.1:8787",
  serverToken: "",
};

const InjectedConfigSchema = z
  .object({
    engineBaseUrl: z.string().min(1),
    engineToken: z.string(),
    serverOrigin: z.string().min(1),
    serverToken: z.string(),
  })
  .partial();

/**
 * @returns The config the shell injected, with loopback defaults for anything it did not set.
 */
export function readConfig(): OvertureConfig {
  // The shell sets `globalThis.overture` before the UI loads; the value is parsed below, so anything unexpected is
  // discarded rather than trusted.
  const raw: unknown = Object.getOwnPropertyDescriptor(
    globalThis,
    "overture",
  )?.value;

  const parsed = InjectedConfigSchema.safeParse(raw);
  const injected = parsed.success ? parsed.data : {};

  return {
    engineBaseUrl: injected.engineBaseUrl ?? DEFAULT_CONFIG.engineBaseUrl,
    engineToken: injected.engineToken ?? DEFAULT_CONFIG.engineToken,
    serverOrigin: injected.serverOrigin ?? DEFAULT_CONFIG.serverOrigin,
    serverToken: injected.serverToken ?? DEFAULT_CONFIG.serverToken,
  };
}

let engine: EngineClient | null = null;
let server: EngineClient | null = null;

/**
 * @returns The one engine client for this window (`docs/SPEC.md` §15).
 */
export function engineClient(): EngineClient {
  if (engine === null) {
    const config = readConfig();

    engine = createEngineClient({
      baseUrl: config.engineBaseUrl,
      token: config.engineToken,
    });
  }

  return engine;
}

/**
 * @returns The client for the Overture server's account routes, such as `/v1/me` (`docs/SPEC.md` §15).
 */
export function serverClient(): EngineClient {
  if (server === null) {
    const config = readConfig();

    server = createEngineClient({
      baseUrl: config.serverOrigin,
      token: config.serverToken,
    });
  }

  return server;
}
