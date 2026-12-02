// desktop: the desktop-only mailbox setup flow, against a real engine and a loopback IMAP server.

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createImapServer } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { z } from "zod";

import { MailAccountViewSchema } from "@overture/shared";

/**
 * A person connects their mailbox on the desktop's own `/desktop/mail` screen, in a real browser, against a
 * **real engine** (`docs/SPEC.md` §12, §15, §20). The mailbox is a loopback TLS server this spec starts and
 * scripts, so the engine really opens IMAP, really signs in, and the screen really shows what came back. Only the
 * Overture server's `/v1/me` is answered by a fixture, because the Google round trip needs the owner's account,
 * and FreeHire is a loopback stub so no live search runs.
 *
 * The app password is a made-up 16-character string; nothing leaves the machine and no real mailbox exists.
 */

const REPO = join(import.meta.dirname, "..", "..");
const SCREENSHOT_DIR = join(REPO, "test-results", "screenshots");
const SERVER = "http://127.0.0.1:8787";
const TOKEN = "e2e-engine-token-0123456789abcdef0123456789";
const APP_PASSWORD = "test-only-pass01";
const WRONG_PASSWORD = "test-only-wrong1";
const MAILBOX = "alex@example.test";

const EngineReady = /"event":"engine\.ready"[^\n]*"url":"(?<url>[^"]+)"/u;

interface Stoppable {
  stop: () => Promise<void> | void;
}

interface ImapFixture extends Stoppable {
  port: number;
  /** Login attempts the fixture saw, so the spec can prove the engine really connected. */
  attempts: string[];
}

interface EngineProcess extends Stoppable {
  url: string;
}

/** The engine a spec talks to: its loopback origin and the bearer token the shell injects. */
interface EngineTarget {
  url: string;
  token: string;
}

/**
 * Starts a loopback IMAP-over-TLS fixture with a self-signed certificate generated for this run.
 *
 * @param appPassword The one password the fixture accepts.
 * @returns The port, the attempts it saw, and a stop function.
 */
async function startImapFixture(appPassword: string): Promise<ImapFixture> {
  const directory = mkdtempSync(join(tmpdir(), "overture-mail-e2e-"));
  const key = join(directory, "key.pem");
  const certificate = join(directory, "cert.pem");

  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      certificate,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
    ],
    { stdio: "pipe" },
  );

  const attempts: string[] = [];

  const server = createImapServer(
    {
      cert: readFileSync(certificate, "utf8"),
      key: readFileSync(key, "utf8"),
    },
    (socket) => {
      socket.write("* OK fixture mailbox ready\r\n");

      let buffer = "";

      socket.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");

        for (;;) {
          const end = buffer.indexOf("\r\n");

          if (end === -1) {
            return;
          }

          const line = buffer.slice(0, end);
          const tag = line.split(" ")[0] ?? "o1";

          buffer = buffer.slice(end + 2);

          if (line.includes(" LOGIN ")) {
            const accepted = line.includes(`"${appPassword}"`);

            attempts.push(accepted ? "accepted" : "refused");

            socket.write(
              accepted
                ? `${tag} OK LOGIN completed\r\n`
                : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials for the fixture mailbox\r\n`,
            );

            continue;
          }

          if (line.includes(" EXAMINE ")) {
            socket.write("* 1 EXISTS\r\n");
            socket.write(`${tag} OK [READ-ONLY] EXAMINE completed\r\n`);

            continue;
          }

          if (line.includes(" LOGOUT")) {
            socket.write("* BYE\r\n");
            socket.write(`${tag} OK LOGOUT completed\r\n`);
            socket.end();

            return;
          }

          socket.write(`${tag} BAD unrecognised command\r\n`);
        }
      });
    },
  );

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = z
    .object({ port: z.number().int().positive() })
    .parse(server.address());

  return {
    attempts,
    port,
    stop: () => {
      server.close();
      rmSync(directory, { force: true, recursive: true });
    },
  };
}

/**
 * Starts a loopback stand-in for FreeHire's three reads, so the engine's scheduler never calls the network.
 *
 * @returns The stub's origin and a stop function.
 */
async function startFreehireStub() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    response.writeHead(200, { "content-type": "application/json" });

    if (url.pathname === "/api/v1/jobs/changes") {
      response.end(JSON.stringify({ data: [], meta: { has_more: false } }));

      return;
    }

    if (url.pathname === "/api/v1/geo/cities") {
      response.end(JSON.stringify({ data: [] }));

      return;
    }

    response.end(
      JSON.stringify({ data: [], meta: { limit: 100, offset: 0, total: 0 } }),
    );
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = z
    .object({ port: z.number().int().positive() })
    .parse(server.address());

  return {
    stop: () => {
      server.close();
    },
    url: `http://127.0.0.1:${String(port)}`,
  };
}

/**
 * Starts a real engine on a fresh data directory, serving the built UI.
 *
 * @param freehireOrigin The FreeHire stub origin.
 * @returns The engine origin and a stop function.
 */
async function startEngine(freehireOrigin: string): Promise<EngineProcess> {
  const dataDir = mkdtempSync(join(tmpdir(), "overture-mail-engine-"));
  const environment: Record<string, string> = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      environment[key] = value;
    }
  }

  delete environment["OVERTURE_ANTHROPIC_API_KEY"];
  delete environment["OVERTURE_AI_DIRECT_ANTHROPIC"];
  environment["OVERTURE_E2E_FIXTURE_SERVICES"] = "1";
  environment["OVERTURE_FREEHIRE_BASE_URL"] = freehireOrigin;

  const child = spawn(
    process.env["OVERTURE_BUN"] ?? "bun",
    ["engine/src/index.ts"],
    { cwd: REPO, env: environment, stdio: ["pipe", "pipe", "pipe"] },
  );

  child.stdin.write(
    JSON.stringify({
      apiToken: TOKEN,
      dbKey: Buffer.alloc(32, 7).toString("base64"),
      dbPath: join(dataDir, "overture.sqlite"),
      parentPid: process.pid,
      port: 0,
      version: "0.1.0",
    }),
  );
  child.stdin.end();

  return await new Promise<EngineProcess>((resolve, reject) => {
    let output = "";
    let errors = "";

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the engine never became ready\n${output}\n${errors}`));
    }, 60_000);

    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");

      const ready = EngineReady.exec(output);

      if (ready?.groups?.["url"] !== undefined) {
        clearTimeout(timer);
        resolve({
          stop: async () => {
            // The engine closes SQLite and its log files on SIGTERM. Wait for it to exit before deleting the
            // data directory, or the recursive remove races the writes and fails with ENOTEMPTY.
            if (child.exitCode === null && child.signalCode === null) {
              const exited = once(child, "exit");

              const killTimer = setTimeout(() => {
                child.kill("SIGKILL");
              }, 10_000);

              child.kill();
              await exited;
              clearTimeout(killTimer);
            }

            rmSync(dataDir, {
              force: true,
              maxRetries: 10,
              recursive: true,
              retryDelay: 100,
            });
          },
          url: ready.groups["url"],
        });
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      errors += chunk.toString("utf8");
    });

    child.on("exit", () => {
      clearTimeout(timer);
      reject(new Error(`the engine exited early\n${output}\n${errors}`));
    });
  });
}

/**
 * Installs the shell's config injection and the one server stand-in the mailbox screen needs.
 *
 * @param context The browser context.
 * @param engine The real engine's origin and token.
 */
async function injectShell(context: BrowserContext, engine: EngineTarget) {
  await context.addInitScript(
    ({ config }) => {
      Object.defineProperty(globalThis, "overture", {
        configurable: false,
        value: config,
        writable: false,
      });
    },
    {
      config: {
        engineBaseUrl: engine.url,
        engineToken: engine.token,
        serverOrigin: SERVER,
        serverToken: "",
      },
    },
  );

  await context.route(`${SERVER}/**`, async (route) => {
    if (new URL(route.request().url()).pathname === "/v1/me") {
      await route.fulfill({
        body: JSON.stringify({
          aiBudgetLeftMicros: 1_000_000,
          limits: {
            applications: null,
            dailyCap: null,
            dailyLimitEditable: true,
            periodDays: null,
          },
          plan: "owner",
          usedPeriod: 0,
          usedToday: 0,
          user: { email: MAILBOX, id: "user_fixture", name: "Alex Example" },
        }),
        contentType: "application/json",
        status: 200,
      });

      return;
    }

    await route.fulfill({ body: "not found", status: 404 });
  });
}

/**
 * Sets the theme before the app loads so screenshots show the mode named.
 *
 * @param page The page under test.
 * @param theme The theme to apply.
 */
async function useTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

/**
 * Fails when the page is wider than its viewport, which is what a clipped layout looks like.
 *
 * @param page The page under test.
 */
async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () =>
      globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe.configure({ mode: "serial" });

test.describe("verification mail on the desktop mailbox screen", () => {
  let imap: ImapFixture | null = null;
  let freehire: (Stoppable & { url: string }) | null = null;
  let engineProcess: EngineProcess | null = null;
  let engine: EngineTarget;

  test.beforeAll(async () => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    imap = await startImapFixture(APP_PASSWORD);
    freehire = await startFreehireStub();
    engineProcess = await startEngine(freehire.url);
    engine = { token: TOKEN, url: engineProcess.url };
  });

  test.afterAll(async () => {
    await engineProcess?.stop();
    await freehire?.stop();
    await imap?.stop();
  });

  test("connects a mailbox, checks it, refuses a wrong app password and disconnects", async ({
    context,
    page,
  }) => {
    test.setTimeout(180_000);

    if (imap === null) {
      throw new Error("the IMAP fixture did not start");
    }

    await useTheme(page, "light");
    await page.setViewportSize({ height: 900, width: 1280 });
    await injectShell(context, engine);

    await page.goto(`${engine.url}/desktop/mail`);
    await expect(
      page.getByRole("heading", { name: "Mailbox", level: 1 }),
    ).toBeVisible();
    await expect(page.getByTestId("mail-status")).toHaveText(
      "No mailbox connected yet.",
    );

    // The screen labels every field it shows.
    await expect(page.getByLabel("Mail server")).toBeVisible();
    await expect(page.getByLabel("Mailbox address")).toBeVisible();
    await expect(page.getByLabel("App password")).toBeVisible();

    const host = `127.0.0.1:${String(imap.port)}`;

    await page.getByLabel("Mail server").fill(host);
    await page.getByLabel("Mailbox address").fill(MAILBOX);
    await page.getByLabel("App password").fill(APP_PASSWORD);
    await page.getByRole("button", { name: "Connect mailbox" }).click();

    await expect(page.getByTestId("mail-status")).toHaveText(
      `Connected to ${host} as ${MAILBOX}.`,
    );
    await expect(page.getByLabel("App password")).toHaveValue("");

    // The app password is never rendered back.
    expect(await page.locator("body").textContent()).not.toContain(
      APP_PASSWORD,
    );

    const stored = MailAccountViewSchema.parse(
      await (
        await fetch(`${engine.url}/api/v1/mail-account`, {
          headers: { authorization: `Bearer ${engine.token}` },
        })
      ).json(),
    );

    expect(stored).toEqual({
      configured: true,
      host,
      user: MAILBOX,
    });

    // Screenshots: 1280 and 390, light and dark (`AGENTS.md`, `DESIGN.md`).
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "mail-setup-1280-light.png"),
    });

    await page.setViewportSize({ height: 844, width: 390 });
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "mail-setup-390-light.png"),
    });

    await page.setViewportSize({ height: 900, width: 1280 });
    await useTheme(page, "dark");
    await page.reload();
    await expect(page.getByTestId("mail-status")).toHaveText(
      `Connected to ${host} as ${MAILBOX}.`,
    );
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "mail-setup-1280-dark.png"),
    });

    await page.setViewportSize({ height: 844, width: 390 });
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "mail-setup-390-dark.png"),
    });
    await page.setViewportSize({ height: 900, width: 1280 });

    // The check opens the mailbox for real and says what happened.
    await page.getByRole("button", { name: "Check mailbox" }).click();
    await expect(page.getByTestId("mail-result")).toHaveText(
      `Connected to 127.0.0.1 and opened the inbox.`,
    );

    // A wrong app password is refused in plain English, without the server's own reply.
    await page.getByLabel("Mail server").fill(host);
    await page.getByLabel("Mailbox address").fill(MAILBOX);
    await page.getByLabel("App password").fill(WRONG_PASSWORD);
    await page.getByRole("button", { name: "Connect mailbox" }).click();

    await expect(page.getByTestId("mail-status")).toHaveText(
      `Connected to ${host} as ${MAILBOX}.`,
    );

    await page.getByRole("button", { name: "Check mailbox" }).click();
    await expect(page.getByTestId("mail-result")).toContainText(
      "was not accepted",
    );
    await expect(page.getByTestId("mail-result")).not.toContainText(
      "AUTHENTICATIONFAILED",
    );

    expect(imap.attempts).toEqual(["accepted", "refused"]);

    // Disconnecting drops a sealed credential, so it asks first.
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(
      page.getByRole("button", { name: "Yes, disconnect" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByTestId("mail-status")).toContainText("Connected to");

    await page.getByRole("button", { name: "Disconnect" }).click();
    await page.getByRole("button", { name: "Yes, disconnect" }).click();
    await expect(page.getByTestId("mail-status")).toHaveText(
      "No mailbox connected yet.",
    );

    const cleared = MailAccountViewSchema.parse(
      await (
        await fetch(`${engine.url}/api/v1/mail-account`, {
          headers: { authorization: `Bearer ${engine.token}` },
        })
      ).json(),
    );

    expect(cleared.configured).toBe(false);
  });
});
