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
import { KEY_DETAIL_FACT_KEYS } from "../../web/shared/key-details.ts";
import {
  AuthSignInResponseSchema,
  OnboardingProgressSchema,
  SettingsSchema,
} from "@overture/shared";
import type { FactKey } from "@overture/shared";

/**
 * A brand-new person signs in and walks Overture's setup in a real browser against a **real engine** (`docs/SPEC.md`
 * §7.0, §11.1, §12, §20): a fresh data directory, the engine's own facts/resume/targets/matches and settings routes,
 * and the built UI the engine serves (`web/dist`). The Google round trip needs the owner's real account, so the spec
 * stands a loopback **Overture account server** in front of it and walks the same HTTP the Worker does:
 * `/desktop/sign-in` → the engine's loopback callback → `/v1/desktop/token`, with the real PKCE verifier check.
 * FreeHire is a loopback fixture too (`OVERTURE_E2E_FIXTURE_SERVICES=1`); the browser opener is a no-op in that mode,
 * so no window opens.
 *
 * Everything the person types stays fake, and the resume is the committed PII-free fixture. Nothing is submitted, and
 * nothing is prepared: the free-trial card check is not wired on the desktop, so the walk stops at the trial prompt
 * with the person's own consent being the only thing that could start it.
 */

const REPO = join(import.meta.dirname, "..", "..");
const PDF = join(REPO, "fixtures/documents/prep-sample-resume.pdf");
const SCREENSHOT_DIR = join(REPO, "test-results", "screenshots");
const TOKEN = "e2e-engine-token-0123456789abcdef0123456789";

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

/** Fake answers for the gaps screen, keyed by fact. Every one is invented. */
const GAP_VALUES: Partial<Record<FactKey, string>> = {
  current_city: "Toronto",
  current_country: "Canada",
  email: "alex@example.test",
  languages: "English (fluent)",
  legal_name: "Alex Example",
  linkedin_url: "https://linkedin.example.test/in/alex",
  notice_period: "Two weeks",
  phone: "+1 555 0100",
  salary_expectation: "90000",
  work_auth: "Yes",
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
      const cities = ["Berlin", "Berlin Kopenick", "Neukolln", "Kreuzberg"];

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

  const parsed = z
    .object({ port: z.number().int().positive() })
    .safeParse(server.address());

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
 * Serves the account server's desktop routes against a loopback origin.
 * @returns The origin and the hooks the test needs.
 */
async function startAccountServer(): Promise<AccountServer> {
  let challenge = "";
  let code = "";
  let deviceToken: string | null = null;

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
      if (
        deviceToken === null ||
        request.headers.authorization !== `Bearer ${deviceToken}`
      ) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "signed_out" }));

        return;
      }

      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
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
async function progress(engine: EngineTarget) {
  const response = await fetch(`${engine.url}/api/v1/onboarding`, {
    headers: { authorization: `Bearer ${engine.token}` },
  });

  return OnboardingProgressSchema.parse(await response.json());
}

/**
 * Reads the engine's settings with the bearer token.
 * @param engine The engine origin and token.
 * @returns The parsed settings.
 */
async function settingsOf(engine: EngineTarget) {
  const response = await fetch(`${engine.url}/api/v1/settings`, {
    headers: { authorization: `Bearer ${engine.token}` },
  });

  return SettingsSchema.parse(await response.json());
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
 * Fills every gap field the resume reader left empty, one at a time, because each fill re-renders the form with the
 * answers so far.
 * @param page The page under test.
 * @param index The gap field to fill next.
 * @returns Nothing once every field has a value.
 */
async function fillMissingGaps(page: Page, index = 0): Promise<void> {
  const key = KEY_DETAIL_FACT_KEYS[index];

  if (key === undefined) {
    return;
  }

  const field = page.locator(`#gaps-${key}`);

  if ((await field.inputValue()) === "") {
    const tag = await field.evaluate((element) => element.tagName);

    if (tag === "SELECT") {
      await field.selectOption("Yes");
    } else {
      await field.fill(GAP_VALUES[key] ?? "Example answer");
    }
  }

  await fillMissingGaps(page, index + 1);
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

  test("signs in, walks setup to the trial prompt, saves settings and signs out", async ({
    context,
    page,
  }) => {
    test.setTimeout(240_000);

    await useTheme(page, "light");
    await page.setViewportSize({ height: 900, width: 1280 });

    await injectShell(context, engine, account?.url ?? "");

    // Sign in — the desktop opens the engine's browser flow. The account server stand-in says who is signed in, so
    // no owner account is involved. The shell opens the engine origin itself, so the walk starts there: a signed-out
    // person must reach the Google button without ever seeing Overture's web landing, email form or bot check.
    await page.goto(`${engine.url}/`);
    await expect(page).toHaveURL(/\/signin$/u, { timeout: 20_000 });
    await expect(
      page.getByRole("heading", { name: "Sign in to Overture" }),
    ).toBeVisible();
    await expectLabelledForm(page);
    await expectNoHorizontalOverflow(page);

    const started = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/api/v1/auth/sign-in"),
    );

    await page.getByRole("button", { name: "Continue with Google" }).click();

    const signIn = new URL(
      AuthSignInResponseSchema.parse(await (await started).json()).url,
    );

    expect(`${signIn.origin}${signIn.pathname}`).toBe(
      `${account?.url ?? ""}/desktop/sign-in`,
    );
    expect(signIn.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{32}$/u);
    expect(signIn.searchParams.get("challenge")).toMatch(
      /^[A-Za-z0-9_-]{43}$/u,
    );
    expect(signIn.searchParams.get("port")).toBe(new URL(engine.url).port);
    await expect(page.getByText("Waiting for your browser…")).toBeVisible();
    await expect(
      page.getByText(
        "Your browser opened the sign-in page. Finish there, then come back to this window; it will move on by itself.",
      ),
    ).toBeVisible();

    // Walk the browser's side: the account server redirects to the engine's loopback callback, which exchanges the
    // code with the PKCE verifier it kept and stores the device token.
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

    // The window polls the engine and moves on by itself, then setup opens on its first unfinished step.
    await page.waitForURL(/\/onboarding\/resume$/u, { timeout: 30_000 });
    await expect(
      page.getByRole("heading", { name: "Upload your resume" }),
    ).toBeVisible();
    await expectLabelledForm(page);

    // Step 1 — one real PDF. The engine reads and stores it; the card shows the file and Continue unlocks.
    const resumeContinue = page.getByRole("button", { name: "Continue" });

    await expect(resumeContinue).toBeDisabled();

    await page.locator('input[type="file"]').setInputFiles({
      buffer: readFileSync(PDF),
      mimeType: "application/pdf",
      name: "prep-sample-resume.pdf",
    });

    await expect(page.getByText("prep-sample-resume.pdf")).toBeVisible({
      timeout: 60_000,
    });
    await expect(resumeContinue).toBeEnabled({ timeout: 30_000 });
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "real-resume-1280-light.png"),
    });

    // Leaving and coming back lands on the first unfinished step (`§7.0` resumable onboarding).
    await page.goto(`${engine.url}/home`);
    await page.waitForURL(/\/onboarding\/gaps$/u, { timeout: 20_000 });

    // Step 2 — only what the resume does not say.
    await expectLabelledForm(page);
    await expectNoHorizontalOverflow(page);

    await fillMissingGaps(page);

    await page.setViewportSize({ height: 844, width: 390 });
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "real-gaps-390-light.png"),
    });
    await page.setViewportSize({ height: 900, width: 1280 });

    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page).toHaveURL(/\/onboarding\/targets$/u);

    // Step 3 — the FreeHire query, built from the person's picks, with the live count.
    await expectLabelledForm(page);

    await page.locator("#onboarding-category").click();
    await page.getByRole("option", { name: "Backend" }).click();

    await page.locator("#w-locations").click();
    await page
      .getByPlaceholder("Search cities or remote regions...")
      .fill("Berlin");
    await page.getByRole("option", { name: "Berlin City City" }).click();

    await expect(page.getByTestId("onboarding-targets-status")).toHaveText(
      "2 open roles match",
      { timeout: 30_000 },
    );

    await page.setViewportSize({ height: 844, width: 390 });
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "real-targets-390-light.png"),
    });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "real-targets-1280-light.png"),
    });

    await page.getByRole("button", { name: "See my matches" }).click();
    await expect(page).toHaveURL(/\/onboarding\/matches$/u);

    // Step 4 — the first matches from the real engine, ranked against the picks.
    await expectLabelledForm(page);
    await expect(page.getByText("Backend engineer")).toBeVisible();
    await expect(page.getByText("Platform engineer")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "real-matches-1280-light.png"),
    });

    // The trial card asks for the person's own agreement, and nothing is prepared before it.
    await page
      .getByRole("button", { name: "Start my 3 free applications" })
      .click();

    const trial = page.getByRole("dialog");

    await expect(
      trial.getByRole("heading", {
        name: "Your first 3 applications are free",
      }),
    ).toBeVisible();
    await expect(trial.getByRole("checkbox")).not.toBeChecked();
    await expect(
      page.getByText("Check the box above to agree and continue."),
    ).toBeVisible();
    expect((await progress(engine)).started).toBe(false);

    await trial.getByRole("checkbox").check();
    await expect(
      trial.getByRole("button", { name: "Continue for free" }),
    ).toBeEnabled();
    expect((await progress(engine)).started).toBe(false);

    // Settings — the time zone and the posting languages write through the real routes.
    await page.goto(`${engine.url}/profile/account`);
    await expect(
      page.getByRole("heading", { name: "Account Settings", level: 1 }),
    ).toBeVisible();

    const before = await settingsOf(engine);

    await page.getByLabel("Time zone").selectOption("Europe/Berlin");

    await expect
      .poll(async () => (await settingsOf(engine)).timeZone, {
        timeout: 15_000,
      })
      .toBe("Europe/Berlin");
    expect((await settingsOf(engine)).dailyLimit).toBe(before.dailyLimit);

    await page
      .getByTestId("settings-posting-languages-row")
      .getByRole("button", { name: "French" })
      .click();

    await expect
      .poll(
        async () => {
          const response = await fetch(`${engine.url}/api/v1/facts`, {
            headers: { authorization: `Bearer ${engine.token}` },
          });

          return z
            .object({ facts: z.record(z.string(), z.string()) })
            .parse(await response.json()).facts.languages;
        },
        { timeout: 15_000 },
      )
      .toContain("fr");

    await page.reload();
    await expect(
      page
        .getByTestId("settings-posting-languages-row")
        .getByRole("button", { name: "French" }),
    ).toHaveAttribute("aria-pressed", "true");

    // Signing out forgets the device token; the account card says so and `/api/v1/me` is signed out.
    await page
      .getByRole("region", { name: "Account and sign-in" })
      .getByRole("button", { name: "Sign out", exact: true })
      .click();

    await expect(page).toHaveURL(/\/signin$/u, { timeout: 20_000 });
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    expect(
      (
        await fetch(`${engine.url}/api/v1/me`, {
          headers: { authorization: `Bearer ${engine.token}` },
        })
      ).status,
    ).toBe(401);

    // The device token lives in the engine's sealed store; it never reaches the UI or the logs.
    expect(engineProcess?.logs() ?? "").not.toContain(
      account?.token() ?? "no-token",
    );
    expect(engineProcess?.logs() ?? "").not.toContain("device-token");

    const final = await progress(engine);

    expect(final.signedIn).toBe(false);
    expect(final.resumeUploaded).toBe(true);
    expect(final.gapsDone).toBe(true);
    expect(final.preferencesSaved).toBe(true);
    expect(final.started).toBe(false);
  });

  test("the web sign-in and sign-up addresses offer Google only, with no email form or bot check", async ({
    browser,
  }) => {
    const context = await browser.newContext();

    await injectShell(context, engine, account?.url ?? "");

    const page = await context.newPage();

    const expectGoogleOnly = async (path: string) => {
      await page.goto(`${engine.url}${path}`);
      await expect(
        page.getByRole("button", { name: "Continue with Google" }),
      ).toBeVisible();
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await expect(page.locator("[data-turnstile]")).toHaveCount(0);
    };

    await expectGoogleOnly("/signin");
    await expectGoogleOnly("/signup");

    await context.close();
  });

  test("tells the person when the engine cannot start sign-in", async ({
    browser,
  }) => {
    const context = await browser.newContext();

    await injectShell(context, engine, account?.url ?? "");
    await context.route("**/api/v1/auth/sign-in", async (route) => {
      await route.fulfill({
        body: JSON.stringify({ error: { code: "server_unreachable" } }),
        contentType: "application/json",
        status: 503,
      });
    });

    const page = await context.newPage();

    await page.goto(`${engine.url}/desktop/sign-in`);
    await page.getByRole("button", { name: "Continue with Google" }).click();

    await expect(page.getByRole("alert")).toContainText(
      "api/v1/auth/sign-in failed with 503",
    );

    await context.close();
  });
});
