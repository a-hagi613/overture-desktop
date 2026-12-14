import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { z } from "zod";

import { AuthSignInResponseSchema } from "@overture/shared";

/**
 * Staying signed in offline (`docs/SPEC.md` §11.1): a real engine serving the built UI, opened at `/` as the window
 * is, against a loopback account server that can be taken off the network. Offline drops every connection, so the
 * engine sees exactly what a computer with no network sees. Every person and value here is invented.
 */

const REPO = join(import.meta.dirname, "..", "..");
const TOKEN = "e2e-engine-token-0123456789abcdef0123456789";
const DEVICE_TOKEN = "device-token-offline-spec";
const UNREACHABLE = /Cannot reach the Overture server/u;

/** The four looks the offline sign-in page is captured in, for review. */
const LOOKS = [
  { height: 900, theme: "light", width: 1280 },
  { height: 900, theme: "dark", width: 1280 },
  { height: 844, theme: "light", width: 390 },
  { height: 844, theme: "dark", width: 390 },
] as const;

/**
 * Captures the page that says the server cannot be reached, in each look and without sideways scrolling.
 * @param page The page, already showing the message.
 * @param index The look to capture next.
 * @returns Nothing once every look is captured.
 */
async function captureOffline(page: Page, index = 0): Promise<void> {
  const look = LOOKS[index];

  if (look === undefined) {
    return;
  }

  await page.setViewportSize({ height: look.height, width: look.width });
  await page.evaluate((theme) => {
    globalThis.localStorage.setItem("overture.theme", theme);
  }, look.theme);
  await page.reload();
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE);
  expect(
    await page.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await page.screenshot({
    path: join(
      REPO,
      "test-results/screenshots",
      `offline-sign-in-${look.theme}-${String(look.width)}.png`,
    ),
  });

  await captureOffline(page, index + 1);
}

/** The account server stand-in: what it is doing decides what the person sees. */
interface AccountServer {
  url: string;
  network: { failing: boolean; offline: boolean; revoked: boolean };
  stop: () => void;
}

async function startAccountServer(): Promise<AccountServer> {
  const network = { failing: false, offline: false, revoked: false };

  const server = createServer((request, response) => {
    if (network.offline) {
      request.socket.destroy();

      return;
    }

    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    const json = (status: number, body: z.core.util.JSONType): void => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };

    if (url.pathname === "/desktop/sign-in") {
      const target = new URL(
        `http://127.0.0.1:${url.searchParams.get("port") ?? "0"}/auth/callback`,
      );

      target.searchParams.set("code", "one-time-code");
      target.searchParams.set("state", url.searchParams.get("state") ?? "");
      response.writeHead(302, { location: target.toString() });
      response.end();
    } else if (url.pathname === "/v1/desktop/token") {
      json(200, {
        expiresAt: "2027-03-01T00:00:00.000Z",
        token: DEVICE_TOKEN,
      });
    } else if (url.pathname === "/v1/me" && network.failing) {
      json(503, { error: "internal" });
    } else if (
      url.pathname === "/v1/me" &&
      !network.revoked &&
      request.headers.authorization === `Bearer ${DEVICE_TOKEN}`
    ) {
      json(200, {
        aiBudgetLeftMicros: 1_000_000,
        limits: {
          applications: 250,
          dailyCap: 10,
          dailyLimitEditable: true,
          periodDays: 30,
        },
        plan: "month",
        usedPeriod: 0,
        usedToday: 0,
        user: {
          email: "alex@example.test",
          id: "user_fixture",
          name: "Alex Example",
        },
      });
    } else if (url.pathname === "/v1/me") {
      json(401, { error: "signed_out" });
    } else {
      json(404, { error: "not_found" });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = z
    .object({ port: z.number().int().positive() })
    .parse(server.address());

  return {
    network,
    stop: () => {
      server.close();
    },
    url: `http://127.0.0.1:${String(port)}`,
  };
}

interface Engine {
  url: string;
  stop: () => Promise<void>;
}

/**
 * Starts a real engine on `dataDir` and waits for its ready line, so a second call is a relaunch of the same app.
 * @param dataDir Where the database lives.
 * @param accountOrigin The account server stand-in.
 * @returns The engine origin and a stop function.
 */
async function startEngine(
  dataDir: string,
  accountOrigin: string,
): Promise<Engine> {
  const child = spawn(
    process.env["OVERTURE_BUN"] ?? "bun",
    ["engine/src/index.ts"],
    {
      cwd: REPO,
      env: {
        ...process.env,
        OVERTURE_E2E_FIXTURE_SERVICES: "1",
        OVERTURE_FREEHIRE_BASE_URL: accountOrigin,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  child.stdin.write(
    JSON.stringify({
      apiToken: TOKEN,
      dbKey: Buffer.alloc(32, 7).toString("base64"),
      dbPath: join(dataDir, "overture.sqlite"),
      parentPid: process.pid,
      port: 0,
      serverOrigin: accountOrigin,
      version: "0.1.0",
    }),
  );
  child.stdin.end();

  const ready = /"event":"engine\.ready"[^\n]*"url":"(?<url>[^"]+)"/u;

  return await new Promise<Engine>((resolve, reject) => {
    let output = "";

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the engine never became ready\n${output}`));
    }, 60_000);

    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");

      const url = ready.exec(output)?.groups?.["url"];

      if (url !== undefined) {
        clearTimeout(timer);
        resolve({
          stop: async () => {
            const exited = once(child, "exit");

            child.kill();
            await exited;
          },
          url,
        });
      }
    });
  });
}

/**
 * Opens the app the way the window does: the shell's injected config, then `/`.
 * @param page The page.
 * @param engine The running engine.
 * @param account The account server stand-in.
 */
async function openApp(
  page: Page,
  engine: Engine,
  account: AccountServer,
): Promise<void> {
  await page.addInitScript(
    (config) => {
      Object.defineProperty(globalThis, "overture", {
        configurable: true,
        value: config,
      });
    },
    {
      engineBaseUrl: engine.url,
      engineToken: TOKEN,
      serverOrigin: account.url,
    },
  );
  await page.goto(`${engine.url}/`);
}

test("stays signed in while the account server is unreachable, and signs out on a real 401", async ({
  context,
}) => {
  test.setTimeout(240_000);

  const account = await startAccountServer();
  const dataDir = mkdtempSync(join(tmpdir(), "overture-offline-e2e-"));
  let engine = await startEngine(dataDir, account.url);

  const relaunch = async (): Promise<Page> => {
    await engine.stop();
    engine = await startEngine(dataDir, account.url);

    const next = await context.newPage();

    await openApp(next, engine, account);

    return next;
  };

  try {
    // A first launch with no token and no network: the sign-in page says why signing in cannot work yet.
    account.network.offline = true;

    let page = await context.newPage();

    await openApp(page, engine, account);
    await expect(page).toHaveURL(/\/signin$/u, { timeout: 20_000 });
    await expect(page.getByRole("alert")).toHaveText(UNREACHABLE);
    await captureOffline(page);
    await page.setViewportSize({ height: 900, width: 1280 });

    // The network comes back and the message goes away by itself.
    account.network.offline = false;
    await expect(page.getByRole("alert")).toHaveCount(0, { timeout: 20_000 });

    const started = page.waitForResponse((response) =>
      response.url().endsWith("/api/v1/auth/sign-in"),
    );

    await page.getByRole("button", { name: "Continue with Google" }).click();

    const signIn = AuthSignInResponseSchema.parse(await (await started).json());

    // The device is linked but the server cannot say who it is yet: the page says so and moves on once it can.
    account.network.failing = true;
    const redirect = await fetch(signIn.url, { redirect: "manual" });

    await fetch(redirect.headers.get("location") ?? "");
    await page.reload();
    await expect(page.getByRole("alert")).toHaveText(UNREACHABLE);
    account.network.failing = false;
    await expect(page).toHaveURL(/\/onboarding/u, { timeout: 30_000 });

    // The server goes down while the app is open: the next recheck keeps the person where they are.
    await page.clock.install();
    await page.reload();
    await expect(page).toHaveURL(/\/onboarding/u);
    account.network.offline = true;

    const recheck = page.waitForResponse((response) =>
      response.url().endsWith("/api/v1/me"),
    );

    await page.clock.fastForward(61_000);
    expect((await recheck).status()).toBe(200);
    await expect(page).toHaveURL(/\/onboarding/u);
    await page.close();

    // The server is down at launch: the app still opens signed in.
    page = await relaunch();
    await expect(page).toHaveURL(/\/onboarding/u, { timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.close();

    // Revoked while offline: nothing changes until the server can be asked, and then the person is signed out.
    account.network.revoked = true;
    page = await context.newPage();
    await page.clock.install();
    await openApp(page, engine, account);
    await expect(page).toHaveURL(/\/onboarding/u, { timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    account.network.offline = false;

    // A recheck already in flight when the network returned answers from before, so allow for the one after it.
    await expect(async () => {
      await page.clock.fastForward(61_000);
      await expect(page).toHaveURL(/\/signin$/u, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await page.close();

    // And the stored answer went with the token: offline again is signed out.
    account.network.offline = true;
    page = await relaunch();
    await expect(page).toHaveURL(/\/signin$/u, { timeout: 30_000 });
    await expect(page.getByRole("alert")).toHaveText(UNREACHABLE);
    await page.close();
  } finally {
    await engine.stop();
    account.stop();
  }
});
