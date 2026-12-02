/**
 * The dev server's engine configuration (`bun run dev`). Vite injects the loopback engine URL and bearer token into
 * the served HTML only; a production build never runs this plugin (`apply: "serve"`), so no token reaches `dist/`.
 */

/** The two variables `scripts/dev.ts` hands Vite. */
export interface DevEngineEnv {
  OVERTURE_DEV_ENGINE_URL?: string | undefined;
  OVERTURE_DEV_ENGINE_TOKEN?: string | undefined;
  OVERTURE_DEV_SERVER_ORIGIN?: string | undefined;
}

/** What the UI's `readConfig()` expects from `globalThis.overture`. */
export interface DevEngineConfig {
  engineBaseUrl: string;
  engineToken: string;
  serverOrigin: string;
}

const DEFAULT_SERVER_ORIGIN = "http://127.0.0.1:8787";

/**
 * Reads the dev engine configuration from the environment.
 * @param env The Vite process environment.
 * @returns The config, or null when the engine URL or token is missing.
 */
export function devEngineConfigFrom(env: DevEngineEnv): DevEngineConfig | null {
  const engineBaseUrl = env.OVERTURE_DEV_ENGINE_URL?.trim() ?? "";
  const engineToken = env.OVERTURE_DEV_ENGINE_TOKEN?.trim() ?? "";

  if (engineBaseUrl === "" || engineToken === "") {
    return null;
  }

  const serverOrigin =
    env.OVERTURE_DEV_SERVER_ORIGIN?.trim() || DEFAULT_SERVER_ORIGIN;

  return { engineBaseUrl, engineToken, serverOrigin };
}

/**
 * Injects `globalThis.overture` before the head closes, so the app reads it before its first render.
 * @param html The index document Vite is serving.
 * @param env The Vite process environment.
 * @returns The document with the dev config, or the document unchanged outside `bun run dev`.
 */
export function injectDevEngineConfig(html: string, env: DevEngineEnv): string {
  const config = devEngineConfigFrom(env);

  if (config === null) {
    return html;
  }

  const script = `    <script>globalThis.overture = ${JSON.stringify(config)};</script>\n`;

  return html.replace("</head>", `${script}  </head>`);
}
