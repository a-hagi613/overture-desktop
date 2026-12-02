/**
 * The real engine and its account-server stand-in for the M2 Live view spec (`docs/SPEC.md` §4.1, §10.5–§10.7, §20).
 *
 * The engine starts exactly as the Tauri shell starts it: one JSON handshake on stdin, a random loopback port, a
 * bearer token and the database key. Its account server is a loopback stand-in, so a quota claim is recorded and
 * answered locally; the apply page is the local Greenhouse fixture board. No request leaves the machine.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import { encodeMasterKey } from "../../engine/src/db/crypto.ts";

const REPO = join(import.meta.dirname, "..", "..");

/** The bearer token the spec injects into the UI and sends with every engine call. */
export const RECOVERY_ENGINE_TOKEN =
  "m2-recovery-live-captcha-spec-token-0123456789";

/** The one stdout object that says the engine is listening. */
const EngineReadySchema = z.object({
  event: z.literal("engine.ready"),
  port: z.number().int(),
  url: z.url(),
});

function bunBinary(): string {
  const real = join(
    process.env["HOME"] ?? "/home/ubuntu",
    ".bun",
    "bin",
    "bun",
  );

  return existsSync(real) ? real : "bun";
}

function parseReadyLine(line: string): { port: number; url: string } | null {
  try {
    const parsed = EngineReadySchema.safeParse(JSON.parse(line));

    return parsed.success
      ? { port: parsed.data.port, url: parsed.data.url }
      : null;
  } catch {
    return null;
  }
}

/** A running engine. */
export interface RecoveryEngine {
  url: string;
  token: string;
  lines: string[];
  stop: () => Promise<void>;
}

/**
 * Starts one engine against a seeded database.
 * @param options The database, key and the account server stand-in.
 * @returns The running engine; stop it in `afterAll`.
 */
export async function startRecoveryEngine(options: {
  dbPath: string;
  key: Uint8Array;
  serverOrigin: string;
}): Promise<RecoveryEngine> {
  const lines: string[] = [];

  const child: ChildProcess = spawn(
    bunBinary(),
    [join(REPO, "engine/src/index.ts")],
    {
      cwd: REPO,
      env: { ...process.env, ANTHROPIC_API_KEY: "" },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");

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

      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
      child.once("exit", (code) => {
        reject(
          new Error(
            `the engine exited with ${String(code)} before ready:\n${lines.join("\n")}`,
          ),
        );
      });
    },
  );

  child.stdin?.end(
    JSON.stringify({
      apiToken: RECOVERY_ENGINE_TOKEN,
      dbKey: encodeMasterKey(options.key),
      dbPath: options.dbPath,
      port: 0,
      serverOrigin: options.serverOrigin,
      shellOrigins: [
        `http://127.0.0.1:${process.env.OVERTURE_E2E_WEB_PORT ?? "5173"}`,
      ],
      version: "0.1.0",
    }),
  );

  const { url } = await ready;

  return {
    lines,
    stop: async () => {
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
    },
    token: RECOVERY_ENGINE_TOKEN,
    url,
  };
}

/** A loopback stand-in for the account server's quota routes. */
export interface QuotaStandIn {
  url: string;
  claims: { applicationId: string | null; token: string | null }[];
  releases: { applicationId: string | null; token: string | null }[];
  close: () => Promise<void>;
}

const QuotaBodySchema = z.object({ applicationId: z.string() });

const AddressSchema = z.object({ port: z.number().int().min(0) });

const AuthorizationSchema = z
  .union([z.string(), z.array(z.string())])
  .optional();

async function readBody(request: IncomingMessage): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];

    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
  });
}

/**
 * Serves `POST /v1/quota/claim` and `/v1/quota/release`, recording both.
 * @returns The origin, what it saw, and a close function.
 */
export async function startQuotaStandIn(): Promise<QuotaStandIn> {
  const claims: QuotaStandIn["claims"] = [];
  const releases: QuotaStandIn["releases"] = [];

  const server = createServer((request, response) => {
    void (async () => {
      try {
        const body = QuotaBodySchema.safeParse(
          JSON.parse((await readBody(request)) || "{}"),
        );

        const authorization = AuthorizationSchema.parse(
          request.headers.authorization,
        );

        const tokenHeader = Array.isArray(authorization)
          ? (authorization[0] ?? null)
          : (authorization ?? null);

        const record = {
          applicationId: body.success ? body.data.applicationId : null,
          token:
            tokenHeader === null ? null : tokenHeader.replace(/^Bearer /u, ""),
        };

        if (request.url === "/v1/quota/claim") {
          claims.push(record);
        }

        if (request.url === "/v1/quota/release") {
          releases.push(record);
        }

        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ remainingToday: 9 }));
      } catch {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "bad_quota_request" }));
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = AddressSchema.parse(server.address());

  return {
    claims,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
    releases,
    url: `http://127.0.0.1:${String(address.port)}`,
  };
}
