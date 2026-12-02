import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { z } from "zod";

import { challengeFor } from "../../engine/src/auth/pkce.ts";
import { GAP_FACT_KEYS } from "../../web/src/lib/gap-facts.ts";
import {
  AuthSignInResponseSchema,
  OnboardingProgressSchema,
} from "@overture/shared";
import type { FactKey } from "@overture/shared";
import type { OnboardingProgress } from "../../web/src/lib/onboarding-flow.ts";

/**
 * A brand-new user walks onboarding Steps 1–5 in a real browser against a **real engine** (`docs/SPEC.md` §7.0,
 * §11.1, §20): a fresh data directory, the engine's own onboarding/facts/resume/preferences/matches/recovery and
 * settings routes, and the built UI the engine serves (`web/dist`). The Google round trip needs the owner's real
 * account, so the spec stands a loopback **Overture account server** in front of it and walks the same HTTP the
 * Worker does: `/desktop/sign-in` → the engine's loopback callback → `/v1/desktop/token`, with the real PKCE
 * verifier check. FreeHire is a loopback fixture too (`OVERTURE_E2E_FIXTURE_SERVICES=1`); the browser opener is a
 * no-op in that mode, so no window opens.
 *
 * Everything the person types stays fake, and the resume is the committed PII-free fixture. Nothing is submitted.
 */

const REPO = join(import.meta.dirname, "..", "..");
const PDF = join(REPO, "fixtures/documents/prep-sample-resume.pdf");
const SCREENSHOT_DIR = join(REPO, "test-results", "screenshots");
const TOKEN = "e2e-engine-token-0123456789abcdef0123456789";
const PASSPHRASE = "correct horse battery";

/** The resume line the reader must find in the fixture PDF, with or without an AI key. */
const RESUME_LINE =
  "Backend engineer with eight years building payment and logistics systems.";

/** What the FreeHire stand-in answers, shaped like the real search payload. */
const FIXTURE_JOBS = [
  {
    apply_url: "https://boards.greenhouse.io/examplelabs/jobs/1",
    cities: ["Berlin"],
    company: "Example Labs",
    countries: ["de"],
    created_at: "2026-11-30T10:00:00.000Z",
    external_id: "examplelabs:1",
    location: "Berlin, DE",
    metros: ["Berlin (DE)"],
    posted_at: "2026-11-30T10:00:00.000Z",
    public_slug: "fixture-backend-engineer",
    regions: ["eu"],
    source: "greenhouse",
    title: "Backend engineer",
    work_mode: "hybrid",
  },
  {
    apply_url: "https://boards.greenhouse.io/sampleworks/jobs/2",
    cities: ["Berlin"],
    company: "Sample Works",
    countries: ["de"],
    created_at: "2026-11-29T10:00:00.000Z",
    external_id: "sampleworks:2",
    location: null,
    metros: ["Berlin (DE)"],
    posted_at: "2026-11-29T10:00:00.000Z",
    public_slug: "fixture-platform-engineer",
    regions: ["eu"],
    source: "greenhouse",
    title: "Platform engineer",
    work_mode: "remote",
  },
] as const;

const GapValueSchema = z.string().min(1);

/** Fake answers for the gaps screen, keyed by fact. Every one is invented. */
const GAP_VALUES: Partial<Record<FactKey, string>> = {
  earliest_start: "Two weeks",
  email: "alex@example.test",
  legal_name: "Alex Example",
  linkedin_url: "https://linkedin.example.test/in/alex",
  notice_period: "Two weeks",
  phone: "+1 555 0100",
  salary_expectation: "90000",
  work_auth: "Authorized to work",
};

interface FixtureServer {
  url: string;
  stop: () => void;
}

interface EngineProcess {
  url: string;
  dataDir: string;
  /** Everything the engine wrote to stdout and stderr, for the no-token-in-logs assertion. */
  logs: () => string;
  stop: () => void;
}

/** The engine a spec talks to: its loopback origin and the bearer token the shell would inject. */
interface EngineTarget {
  url: string;
  token: string;
}

/**
 * Serves the two FreeHire reads onboarding makes: a job search and a city lookup.
 * @returns The fixture origin and a stop function.
 */
async function startFreehireFixture(): Promise<FixtureServer> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    if (url.pathname === "/api/v1/jobs/search") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          data: FIXTURE_JOBS,
          meta: { limit: 100, offset: 0, total: FIXTURE_JOBS.length },
        }),
      );

      return;
    }

    if (url.pathname === "/api/v1/jobs/changes") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [], meta: { has_more: false } }));

      return;
    }

    if (url.pathname === "/api/v1/geo/cities") {
      const cities = [
        "Berlin",
        "Berlin Kopenick",
        "Neukolln",
        "Kreuzberg",
        "Charlottenburg",
        "Friedrichshain",
        "Marzahn",
        "Mitte",
        "Gesundbrunnen",
        "Wedding",
        "Hellersdorf",
        "Reinickendorf",
        "Moabit",
        "Steglitz",
        "Kopenick",
        "Tempelhof",
        "Neu Hohenschonhausen",
        "Friedrichsfelde",
        "Mariendorf",
        "Pankow",
      ];

      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          data: cities.map((city) => ({ country: "DE", value: city })),
        }),
      );

      return;
    }

    response.writeHead(404);
    response.end("not found");
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();

  const parsed = z
    .object({ port: z.number().int().positive() })
    .safeParse(address);

  if (!parsed.success) {
    throw new Error("the FreeHire fixture did not bind a port");
  }

  return {
    stop: () => {
      server.close();
    },
    url: `http://127.0.0.1:${String(parsed.data.port)}`,
  };
}

/** The stand-in Overture account server: the same routes and PKCE check the Worker runs (`§11.1`). */
interface AccountServer {
  url: string;
  token: () => string | null;
  setMeStatus: (status: number) => void;
  stop: () => void;
}

/**
 * Reads one request body as text.
 * @param request The request.
 * @returns Its body.
 */
async function readBody(request: IncomingMessage): Promise<string> {
  const decoder = new TextDecoder();
  let body = "";

  for await (const chunk of request) {
    body += decoder.decode(z.instanceof(Uint8Array).parse(chunk), {
      stream: true,
    });
  }

  return body + decoder.decode();
}

/**
 * Serves the account server's three desktop routes against a loopback origin.
 * @returns The origin and the hooks the test needs.
 */
async function startAccountServer(): Promise<AccountServer> {
  let challenge = "";
  let code = "";
  let deviceToken: string | null = null;
  let meStatus = 200;

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    if (url.pathname === "/desktop/sign-in" && request.method === "GET") {
      const state = url.searchParams.get("state") ?? "";
      const port = Number(url.searchParams.get("port") ?? "0");

      challenge = url.searchParams.get("challenge") ?? "";
      code = `code-${String(Date.now())}`;

      if (state === "" || challenge === "" || port < 1) {
        response.writeHead(400);
        response.end("invalid sign-in request");

        return;
      }

      const target = new URL(`http://127.0.0.1:${String(port)}/auth/callback`);

      target.searchParams.set("code", code);
      target.searchParams.set("state", state);
      response.writeHead(302, {
        "cache-control": "no-store",
        location: target.toString(),
      });
      response.end();

      return;
    }

    if (url.pathname === "/v1/desktop/token" && request.method === "POST") {
      const body = z
        .object({ code: z.string(), verifier: z.string() })
        .parse(JSON.parse(await readBody(request)));

      if (
        body.code !== code ||
        challenge === "" ||
        (await challengeFor(body.verifier)) !== challenge
      ) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "invalid_grant" }));

        return;
      }

      deviceToken = `device-token-${String(Date.now())}`;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          expiresAt: "2027-03-01T00:00:00.000Z",
          token: deviceToken,
        }),
      );

      return;
    }

    if (url.pathname === "/v1/me" && request.method === "GET") {
      if (meStatus !== 200) {
        response.writeHead(meStatus, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "signed_out" }));

        return;
      }

      if (request.headers.authorization !== `Bearer ${String(deviceToken)}`) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "signed_out" }));

        return;
      }

      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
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
          user: {
            email: "alex@example.test",
            id: "user_fixture",
            name: "Alex Example",
          },
        }),
      );

      return;
    }

    if (url.pathname === "/v1/billing" && request.method === "GET") {
      if (request.headers.authorization !== `Bearer ${String(deviceToken)}`) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "signed_out" }));

        return;
      }

      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          cancelAtPeriodEnd: false,
          currentPeriodEnd: null,
          enabled: true,
          hasCustomer: false,
          plan: "trial",
          plans: [
            {
              applications: 50,
              available: true,
              kind: "week",
              periodDays: 7,
              priceUsd: 9.99,
            },
            {
              applications: 250,
              available: true,
              kind: "month",
              periodDays: 30,
              priceUsd: 29.99,
            },
          ],
          status: null,
        }),
      );

      return;
    }

    response.writeHead(404);
    response.end("not found");
  }

  const server = createServer((request, response) => {
    void (async () => {
      try {
        await handle(request, response);
      } catch {
        response.writeHead(500);
        response.end("error");
      }
    })();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const parsed = z
    .object({ port: z.number().int().positive() })
    .safeParse(server.address());

  if (!parsed.success) {
    throw new Error("the account fixture did not bind a port");
  }

  return {
    setMeStatus: (status) => {
      meStatus = status;
    },
    stop: () => {
      server.close();
    },
    token: () => deviceToken,
    url: `http://127.0.0.1:${String(parsed.data.port)}`,
  };
}

/**
 * Starts a real engine on a fresh data directory, serving the built UI, and waits for its ready line.
 * @param freehireOrigin The loopback FreeHire fixture origin.
 * @param accountOrigin The loopback Overture account server origin.
 * @returns The engine origin and a stop function.
 */
async function startEngine(
  freehireOrigin: string,
  accountOrigin: string,
): Promise<EngineProcess> {
  const dataDir = mkdtempSync(join(tmpdir(), "overture-onboarding-e2e-"));
  const environment: Record<string, string> = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      environment[key] = value;
    }
  }

  // A developer's direct Anthropic key would change what the resume reader returns; the flow must be the same
  // with and without AI, so the spec never spends it.
  delete environment["OVERTURE_ANTHROPIC_API_KEY"];
  delete environment["OVERTURE_AI_DIRECT_ANTHROPIC"];
  environment["OVERTURE_E2E_FIXTURE_SERVICES"] = "1";
  environment["OVERTURE_FREEHIRE_BASE_URL"] = freehireOrigin;

  const child = spawn(
    process.env["OVERTURE_BUN"] ?? "bun",
    ["engine/src/index.ts"],
    {
      cwd: REPO,
      env: environment,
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

  return await new Promise<EngineProcess>((resolve, reject) => {
    let output = "";
    let errors = "";

    const finish = (): void => {
      clearTimeout(timer);
      child.kill();
      reject(new Error(`the engine never became ready\n${output}\n${errors}`));
    };

    const timer = setTimeout(finish, 60_000);

    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");

      const match = ready.exec(output);

      if (match?.groups?.["url"] !== undefined) {
        clearTimeout(timer);
        resolve({
          dataDir,
          logs: () => `${output}${errors}`,
          stop: () => {
            child.kill();
          },
          url: match.groups["url"],
        });
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      errors += chunk.toString("utf8");
    });

    child.on("exit", () => {
      finish();
    });
  });
}

/**
 * Installs the shell's config injection, the only thing the Tauri webview receives before it loads.
 * @param context The browser context.
 * @param engine The real engine's origin and token.
 * @param serverOrigin The loopback account server origin.
 */
async function injectShell(
  context: BrowserContext,
  engine: EngineTarget,
  serverOrigin: string,
): Promise<void> {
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
        serverOrigin,
      },
    },
  );
}

/**
 * Sets the theme before the app loads so screenshots show the mode named.
 * @param page The page under test.
 * @param theme The theme to apply.
 */
async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

/**
 * Reads the engine's progress with the bearer token.
 * @param engine The engine origin and token.
 * @returns The parsed progress.
 */
async function progress(engine: EngineTarget): Promise<OnboardingProgress> {
  const response = await fetch(`${engine.url}/api/v1/onboarding`, {
    headers: { authorization: `Bearer ${engine.token}` },
  });

  return OnboardingProgressSchema.parse(await response.json());
}

/**
 * Fails when the page is wider than its viewport, which is what a clipped layout looks like.
 * @param page The page under test.
 */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Checks that every visible field in `main` is reachable by an accessible name, and that there is one h1.
 * @param page The page under test.
 */
async function expectLabelledForm(page: Page): Promise<void> {
  const unlabelled = await page
    .locator("main input, main select")
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        if (
          !(element instanceof HTMLInputElement) &&
          !(element instanceof HTMLSelectElement)
        ) {
          return [];
        }

        const type = element.getAttribute("type");

        if (type === "hidden" || element.disabled) {
          return [];
        }

        const labelled =
          (element.labels?.length ?? 0) > 0 ||
          (element.getAttribute("aria-label") ?? "").trim() !== "";

        return labelled ? [] : [element.id || element.name || element.tagName];
      }),
    );

  expect(unlabelled).toEqual([]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
}

/**
 * Runs one asynchronous step, then the next, so the walk stays sequential.
 * @param index The step to run.
 * @param steps The step functions, in order.
 */
async function runSteps(
  index: number,
  steps: readonly (() => Promise<void>)[],
): Promise<void> {
  const step = steps[index];

  if (step === undefined) {
    return;
  }

  await step();
  await runSteps(index + 1, steps);
}

test.describe.configure({ mode: "serial" });

test.describe("a fresh user against a real engine", () => {
  let engineProcess: EngineProcess | null = null;
  let freehire: FixtureServer | null = null;
  let account: AccountServer | null = null;
  let engine: EngineTarget;

  test.beforeAll(async () => {
    freehire = await startFreehireFixture();
    account = await startAccountServer();
    engineProcess = await startEngine(freehire.url, account.url);
    engine = { token: TOKEN, url: engineProcess.url };
  });

  test.afterAll(() => {
    engineProcess?.stop();
    freehire?.stop();
    account?.stop();
  });

  test("completes onboarding Steps 1–6, resumes, saves the recovery file and changes Settings", async ({
    context,
    page,
  }) => {
    test.setTimeout(240_000);

    await useTheme(page, "light");
    await page.setViewportSize({ height: 900, width: 1280 });

    await injectShell(context, engine, account?.url ?? "");

    await runSteps(0, [
      // Step 1 — sign in. The system browser leaves for the server with PKCE values; the server stand-in says
      // who is signed in, and the step advances without the owner's Google account.
      async () => {
        await page.goto(`${engine.url}/`);
        await expect(
          page.getByRole("heading", { name: "Sign in with Google" }),
        ).toBeVisible();
        await expectLabelledForm(page);
        await expectNoHorizontalOverflow(page);

        // The first tab stop from the top of the page is the skip link, and it moves focus to the one main
        // landmark (`DESIGN.md` §11).
        await page.evaluate(() => {
          globalThis.document.body.tabIndex = -1;
          globalThis.document.body.focus();
        });
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("link", { name: "Skip to content" }),
        ).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(page.locator("#main-content")).toBeFocused();

        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-sign-in-1280-light.png"),
        });

        const started = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            response.url().endsWith("/api/v1/auth/sign-in"),
        );

        await page.getByTestId("google-sign-in").click();

        const signIn = new URL(
          AuthSignInResponseSchema.parse(await (await started).json()).url,
        );

        expect(`${signIn.origin}${signIn.pathname}`).toBe(
          `${account?.url ?? ""}/desktop/sign-in`,
        );
        expect(signIn.searchParams.get("state")).toMatch(
          /^[A-Za-z0-9_-]{32}$/u,
        );
        expect(signIn.searchParams.get("challenge")).toMatch(
          /^[A-Za-z0-9_-]{43}$/u,
        );
        expect(signIn.searchParams.get("port")).toBe(new URL(engine.url).port);
        await expect(
          page.getByText("Waiting for you to finish in your browser."),
        ).toBeVisible();

        // Walk the browser's side: the account server redirects to the engine's loopback callback, which
        // exchanges the code with the PKCE verifier it kept and stores the device token.
        const redirect = await fetch(signIn, { redirect: "manual" });

        expect(redirect.status).toBe(302);

        const callback = new URL(redirect.headers.get("location") ?? "");

        expect(callback.origin).toBe(engine.url);
        expect(callback.pathname).toBe("/auth/callback");
        expect(callback.searchParams.get("state")).toBe(
          signIn.searchParams.get("state"),
        );

        const pageResponse = await fetch(callback);
        const pageBody = await pageResponse.text();

        expect(pageResponse.status).toBe(200);
        expect(pageBody).toContain("You can close this tab");
        expect(pageBody).not.toContain(account?.token() ?? "no-token");

        const me = await fetch(`${engine.url}/api/v1/me`, {
          headers: { authorization: `Bearer ${engine.token}` },
        });

        const meBody = await me.text();

        expect(me.status).toBe(200);
        expect(meBody).not.toContain(account?.token() ?? "no-token");
        expect(meBody).not.toContain("device-token");

        await page.waitForURL(/\/onboarding\/resume$/u, { timeout: 20_000 });
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
      },

      // Step 2 — one real PDF. The engine reads and stores it; the lines appear and Continue unlocks.
      async () => {
        await expect(page.getByTestId("resume-continue")).toBeDisabled();
        await expectLabelledForm(page);

        await page.getByTestId("resume-file").setInputFiles({
          buffer: readFileSync(PDF),
          mimeType: "application/pdf",
          name: "prep-sample-resume.pdf",
        });

        await expect(page.getByText(RESUME_LINE)).toBeVisible({
          timeout: 120_000,
        });
        await expect(page.getByTestId("resume-continue")).toBeEnabled();
        await expectNoHorizontalOverflow(page);
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-resume-1280-light.png"),
        });

        // Leaving and coming back lands on the first unfinished step (`§7.0` resumable onboarding).
        await page.goto(`${engine.url}/`);
        await page.waitForURL(/\/onboarding\/gaps$/u, { timeout: 20_000 });
      },

      // Step 3 — only what the resume does not say.
      async () => {
        await expect(page).toHaveURL(/\/onboarding\/gaps$/u);
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expectLabelledForm(page);
        await expectNoHorizontalOverflow(page);

        const fillGap = async (index: number): Promise<void> => {
          const key = GAP_FACT_KEYS[index];

          if (key === undefined) {
            return;
          }

          const field = page.locator(`#fact-${key}`);

          if ((await field.count()) > 0) {
            if (
              (await field.evaluate((element) => element.tagName)) === "SELECT"
            ) {
              await field.selectOption("no");
            } else if (!key.startsWith("eeo_")) {
              await field.fill(
                GapValueSchema.parse(GAP_VALUES[key] ?? "Example"),
              );
            }
          }

          await fillGap(index + 1);
        };

        await fillGap(0);

        const prefer = page.getByRole("button", { name: "Prefer not to say" });
        const preferCount = await prefer.count();

        // Each click re-renders the form with the previous answers, so they must land one at a time.
        const choosePreferNot = async (index: number): Promise<void> => {
          if (index >= preferCount) {
            return;
          }

          await prefer.nth(index).click();
          await choosePreferNot(index + 1);
        };

        await choosePreferNot(0);

        await page.setViewportSize({ height: 844, width: 390 });
        await expectNoHorizontalOverflow(page);
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-gaps-390-light.png"),
        });
        await page.setViewportSize({ height: 900, width: 1280 });

        await page.getByTestId("gaps-submit").click();
      },

      // Step 4 — the FreeHire query, built from the person's picks, with the live count.
      async () => {
        await expect(page).toHaveURL(/\/onboarding\/preferences$/u);
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expectLabelledForm(page);

        await page.getByRole("button", { name: "Software & IT" }).click();
        await page.getByRole("checkbox").first().check();
        await page
          .getByPlaceholder("Type a country, region or city")
          .fill("Berlin");

        const result = page
          .getByRole("listitem")
          .filter({ hasText: "Berlin (city)" });

        await result.getByTestId("place-add").click();
        await page.getByRole("button", { name: "Remote", exact: true }).click();

        // The place results are a bounded list, not a page-long wall (`DESIGN.md` §10).
        const results = page.locator("ul").filter({ has: result });

        const box = await results.evaluate((element) => ({
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
        }));

        expect(box.clientHeight).toBeLessThanOrEqual(320);

        await expect(page.getByTestId("live-count")).toHaveText(
          "2 open jobs match these preferences.",
        );

        await page.setViewportSize({ height: 844, width: 390 });
        await expectNoHorizontalOverflow(page);
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-preferences-390-light.png"),
        });
        await page.setViewportSize({ height: 900, width: 1280 });
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-preferences-1280-light.png"),
        });

        await page.getByTestId("preferences-submit").click();
      },

      // Step 5 — the plan: the trial plus Overture's Weekly and Monthly prices, all 390/1280 light and dark.
      async () => {
        await expect(page).toHaveURL(/\/onboarding\/plan$/u);
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expectLabelledForm(page);
        await expect(
          page.getByText("Free trial", { exact: true }),
        ).toBeVisible();
        await expect(page.getByText("$9.99", { exact: true })).toBeVisible();
        await expect(page.getByText("$29.99", { exact: true })).toBeVisible();
        await expectNoHorizontalOverflow(page);

        await page.setViewportSize({ height: 900, width: 1280 });
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-plan-1280-light.png"),
        });
        await page.getByRole("button", { name: "Account menu" }).click();
        await page
          .getByRole("menu")
          .getByText("Dark mode", { exact: true })
          .click();
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-plan-1280-dark.png"),
        });
        await page.getByRole("button", { name: "Use light theme" }).click();

        await page.setViewportSize({ height: 844, width: 390 });
        await expectNoHorizontalOverflow(page);
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-plan-390-light.png"),
        });

        // The theme toggle hides below `md`; the phone screenshot applies the same `dark` class the toggle sets.
        await page.evaluate(() => {
          globalThis.document.documentElement.classList.add("dark");
        });
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-plan-390-dark.png"),
        });
        await page.evaluate(() => {
          globalThis.document.documentElement.classList.remove("dark");
        });
        await page.setViewportSize({ height: 900, width: 1280 });

        await page.getByTestId("plan-continue").click();
      },

      // Step 6 — the first matches, then Start.
      async () => {
        await expect(page).toHaveURL(/\/onboarding\/matches$/u);
        await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
        await expectLabelledForm(page);
        await expect(page.getByText("Backend engineer")).toBeVisible();
        await expect(page.getByText("Platform engineer")).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, "real-matches-1280-light.png"),
        });

        await page.getByTestId("start-search").click();
      },

      // Recovery prompt, then the app.
      async () => {
        await expect(page).toHaveURL(/\/onboarding\/recovery$/u);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expectLabelledForm(page);

        await page.getByLabel("Passphrase").fill(PASSPHRASE);
        await page.getByLabel("Type it again").fill(PASSPHRASE);
        await page.getByTestId("recovery-export").click();
        await expect(page.getByText(/^Saved to /u)).toBeVisible({
          timeout: 10_000,
        });

        await page.getByTestId("finish-onboarding").click();
        await expect(page).toHaveURL(/\/review$/u);
      },

      // Settings writes through the real settings route.
      async () => {
        await page.goto(`${engine.url}/profile/account/mail`);
        await expect(
          page.getByRole("heading", { name: "Account Settings", level: 1 }),
        ).toBeVisible();

        await page.goto(`${engine.url}/profile/account/preferences`);

        const keepAwake = page.getByRole("switch", {
          name: "Keep this computer awake while it is plugged in",
        });

        const wasOn = await keepAwake.isChecked();

        await keepAwake.click();

        await page.goto(`${engine.url}/profile/account/mail`);
        await page.getByLabel("Applications a day").fill("5");
        await page.getByLabel("Applications a day").press("Tab");
        await expect
          .poll(
            async () => {
              const response = await fetch(`${engine.url}/api/v1/settings`, {
                headers: { authorization: `Bearer ${engine.token}` },
              });

              return z
                .object({ dailyLimit: z.number(), keepAwake: z.boolean() })
                .parse(await response.json());
            },
            { timeout: 10_000 },
          )
          .toEqual({ dailyLimit: 5, keepAwake: !wasOn });

        expect((await progress(engine)).signedIn).toBe(true);

        // Signing out forgets the device token; the account card says so and /v1/me is signed out.
        // Sign-in and sign-out are on Account Settings → Security & sessions.
        await page.goto(`${engine.url}/profile/account/security`);
        await page.getByTestId("sign-out").click();
        await expect(
          page.getByText("You are not signed in on this computer."),
        ).toBeVisible();
        expect(
          (
            await fetch(`${engine.url}/api/v1/me`, {
              headers: { authorization: `Bearer ${engine.token}` },
            })
          ).status,
        ).toBe(401);
      },
    ]);

    const state2 = await progress(engine);

    // The device token lives in the engine's sealed store; it never reaches the UI or the logs.
    expect(engineProcess?.logs() ?? "").not.toContain(
      account?.token() ?? "no-token",
    );
    expect(engineProcess?.logs() ?? "").not.toContain("device-token");
    // Signing out also clears the onboarding flag, so the next launch asks for sign-in again.
    expect(state2.signedIn).toBe(false);
    expect(state2.resumeUploaded).toBe(true);
    expect(state2.gapsDone).toBe(true);
    expect(state2.preferencesSaved).toBe(true);
    expect(state2.planChosen).toBe(true);
    expect(state2.started).toBe(true);
  });

  test("tells the user when the account server cannot be reached", async ({
    browser,
  }) => {
    const context = await browser.newContext();

    await injectShell(context, engine, account?.url ?? "");
    await context.route("**/api/v1/me", async (route) => {
      await route.fulfill({ body: "down", status: 503 });
    });

    const page = await context.newPage();

    await page.goto(`${engine.url}/onboarding/sign-in`);
    await page.getByTestId("google-sign-in").click();

    await expect(
      page.getByText(
        "We could not reach your Overture account. Check the connection, then try again.",
      ),
    ).toBeVisible();

    await context.close();
  });
});
