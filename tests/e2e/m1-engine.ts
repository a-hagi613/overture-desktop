/**
 * Starts and stops a real engine process for the M1 review spec (`docs/SPEC.md` §4.1, §20).
 *
 * The engine is spawned exactly as the Tauri shell spawns it: one JSON handshake on stdin, a loopback port, a
 * bearer token and the database key. The spec drives the real HTTP API behind the real UI against it.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { encodeMasterKey } from "../../engine/src/db/crypto.ts";
import { z } from "zod";

const REPO = join(import.meta.dirname, "..", "..");

/** The bearer token the spec injects into the UI and sends with every engine call. */
export const ENGINE_TOKEN = "m1-review-approve-spec-token-0123456789";

/** The loopback origin the UI dev server runs on. */
/** The web dev server origin; `OVERTURE_E2E_WEB_PORT` moves it off the shared default 5173 (see playwright.config.ts). */
export const UI_ORIGIN = `http://127.0.0.1:${process.env.OVERTURE_E2E_WEB_PORT ?? "5173"}`;

/** The one stdout object that says the engine is listening. */
const EngineReadySchema = z.object({
  event: z.literal("engine.ready"),
  port: z.number().int(),
  url: z.url(),
});

interface EngineReady {
  port: number;
  url: string;
}

/**
 * Reads one stdout line, keeping only the ready handshake.
 * @param line One line the engine printed.
 * @returns The port and URL, or null for a log line.
 */
function parseReadyLine(line: string): EngineReady | null {
  try {
    const parsed = EngineReadySchema.safeParse(JSON.parse(line));

    return parsed.success
      ? { port: parsed.data.port, url: parsed.data.url }
      : null;
  } catch {
    // A non-JSON line is a log line.
    return null;
  }
}

/** A running engine with the lines it printed. */
export interface EngineHandle {
  port: number;
  url: string;
  token: string;
  process: ChildProcess;
  lines: string[];
  stop: () => Promise<void>;
}

function bunBinary(): string {
  const real = join(
    process.env["HOME"] ?? "/home/ubuntu",
    ".bun",
    "bin",
    "bun",
  );

  return existsSync(real) ? real : "bun";
}

/**
 * Starts one engine against a seeded database and waits for `engine.ready`.
 * @param options The database, key, port and the UI origin allowed to call the engine.
 * @returns The running engine.
 */
export async function startEngine(options: {
  dbPath: string;
  key: Uint8Array;
  port: number;
}): Promise<EngineHandle> {
  const lines: string[] = [];

  const child = spawn(bunBinary(), [join(REPO, "engine/src/index.ts")], {
    cwd: REPO,
    env: { ...process.env, ANTHROPIC_API_KEY: "" },
    stdio: ["pipe", "pipe", "pipe"],
  });

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");

  const ready = new Promise<{ port: number; url: string }>(
    (resolve, reject) => {
      let buffer = "";

      const onData = (chunk: string) => {
        buffer += chunk;

        for (;;) {
          const newline = buffer.indexOf("\n");

          if (newline === -1) {
            return;
          }

          const line = buffer.slice(0, newline);

          buffer = buffer.slice(newline + 1);
          lines.push(line);

          const readyLine = parseReadyLine(line);

          if (readyLine !== null) {
            resolve(readyLine);
          }
        }
      };

      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.once("exit", (code) => {
        reject(
          new Error(
            `the engine exited with ${String(code)} before ready:\n${lines.join("\n")}`,
          ),
        );
      });
    },
  );

  child.stdin.end(
    JSON.stringify({
      apiToken: ENGINE_TOKEN,
      dbKey: encodeMasterKey(options.key),
      dbPath: options.dbPath,
      port: options.port,
      shellOrigins: [UI_ORIGIN],
      version: "0.1.0",
    }),
  );

  const { port, url } = await ready;

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null) {
      return;
    }

    child.kill("SIGTERM");

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 10_000);

      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  return { lines, port, process: child, stop, token: ENGINE_TOKEN, url };
}
