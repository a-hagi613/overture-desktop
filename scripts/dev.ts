/**
 * `bun run dev` — the engine and the desktop UI together (`README.md`, `AGENTS.md`).
 *
 * The engine is started exactly as the Tauri shell starts it: one JSON handshake on stdin, a loopback port and a
 * bearer token. Its database and key live in `~/.overture-dev` (or `OVERTURE_DEV_DATA_DIR`), outside the repository,
 * so development data survives a restart and never enters git. The UI then runs on Vite, which injects the engine's
 * URL and token into the page only while serving; a production build never contains them.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { z } from "zod";

import {
  devHandshake,
  readOrCreateDevKey,
  resolveDevPaths,
} from "./dev-config.ts";

const root = join(import.meta.dirname, "..");
const UI_ORIGIN = "http://127.0.0.1:5173";
const DEFAULT_SERVER_ORIGIN = "http://127.0.0.1:8787";
const READY_TIMEOUT_MS = 30_000;
const VERSION = "0.1.0";

const EngineReadySchema = z.object({
  event: z.literal("engine.ready"),
  port: z.number().int(),
  url: z.url(),
});

interface RunningEngine {
  child: ChildProcess;
  url: string;
}

/**
 * Reads the one stdout line that says the engine is listening.
 * @param line A line the engine printed.
 * @returns The URL, or null for a log line.
 */
function parseReady(line: string): string | null {
  try {
    const parsed = EngineReadySchema.safeParse(JSON.parse(line));

    return parsed.success ? parsed.data.url : null;
  } catch {
    // A line that is not JSON is a log line.
    return null;
  }
}

/**
 * Starts the engine and waits for `engine.ready`.
 * @param handshake The token, database and origins.
 * @returns The child and its loopback URL.
 */
async function startEngine(
  handshake: ReturnType<typeof devHandshake>,
): Promise<RunningEngine> {
  const child = spawn(
    process.execPath,
    [join(root, "engine", "src", "index.ts")],
    {
      cwd: root,
      // Never let a dev run talk to Anthropic by accident; the AI settings stay on their local defaults.
      env: { ...process.env, ANTHROPIC_API_KEY: "" },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );

  const { stdin, stdout } = child;

  stdin.end(JSON.stringify(handshake));

  return await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(
        new Error(
          `the engine did not become ready in ${String(READY_TIMEOUT_MS / 1000)} s`,
        ),
      );
    }, READY_TIMEOUT_MS);

    const lines = createInterface({ input: stdout });

    lines.on("line", (line) => {
      const url = parseReady(line);

      if (url === null) {
        process.stdout.write(`engine: ${line}\n`);

        return;
      }

      clearTimeout(timer);
      resolve(url);
    });

    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(
        new Error(
          `the engine exited with code ${String(code)} before it was ready`,
        ),
      );
    });
  }).then((url) => ({ child, url }));
}

/**
 * Starts Vite with the engine URL and token in its environment.
 * @param engineUrl The engine URL from `engine.ready`.
 * @param engineToken The bearer token.
 * @param serverOrigin The account server the UI displays.
 * @returns The Vite child process.
 */
function startUi(
  engineUrl: string,
  engineToken: string,
  serverOrigin: string,
): ChildProcess {
  const vite = join(root, "node_modules", "vite", "bin", "vite.js");

  if (!existsSync(vite)) {
    throw new Error("Vite is not installed; run bun install first");
  }

  return spawn(
    process.execPath,
    [vite, "--config", join(root, "web", "vite.config.ts")],
    {
      cwd: root,
      env: {
        ...process.env,
        OVERTURE_DEV_ENGINE_TOKEN: engineToken,
        OVERTURE_DEV_ENGINE_URL: engineUrl,
        OVERTURE_DEV_SERVER_ORIGIN: serverOrigin,
      },
      stdio: "inherit",
    },
  );
}

async function main(): Promise<void> {
  const dataDir = process.env["OVERTURE_DEV_DATA_DIR"];
  const paths = resolveDevPaths(homedir(), dataDir);

  const dbKey = readOrCreateDevKey(paths.keyPath, (length) =>
    randomBytes(length),
  );

  const apiToken = randomBytes(32).toString("hex");

  const serverOrigin =
    process.env["OVERTURE_DEV_SERVER_ORIGIN"]?.trim() || DEFAULT_SERVER_ORIGIN;

  const handshake = devHandshake({
    apiToken,
    dbKey,
    dbPath: paths.dbPath,
    serverOrigin,
    uiOrigin: UI_ORIGIN,
    version: VERSION,
  });

  const engine = await startEngine(handshake);
  const ui = startUi(engine.url, apiToken, serverOrigin);

  process.stdout.write(
    [
      "",
      "Overture dev",
      `  engine  ${engine.url}`,
      `  UI      ${UI_ORIGIN}/`,
      `  data    ${paths.directory}`,
      "  Ctrl+C stops both.",
      "",
    ].join("\n"),
  );

  let stopping = false;

  const stop = (code: number): void => {
    if (stopping) {
      return;
    }

    stopping = true;
    engine.child.kill("SIGTERM");
    ui.kill("SIGTERM");
    process.exit(code);
  };

  engine.child.once("exit", () => {
    stop(1);
  });
  ui.once("exit", (code) => {
    stop(code ?? 1);
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      stop(0);
    });
  }
}

await main();
