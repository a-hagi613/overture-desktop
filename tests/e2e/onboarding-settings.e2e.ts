import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
import {
  KEY_DETAIL_FACT_KEYS,
  KEY_DETAIL_FACT_LABELS,
} from "../../web/shared/key-details.ts";
import { SearchProfilesSchema, SettingsSchema } from "@overture/shared";
import type { KeyDetailFactKey } from "../../web/shared/key-details.ts";
import type { SearchProfile, Settings } from "@overture/shared";
import { z } from "zod";

import { mockShell } from "./shell-fixtures.ts";

/**
 * A fresh user walks Overture's setup (resume, gaps, preferences, matches) and then edits the profile screens, in a
 * real browser, against a seeded engine (`docs/SPEC.md` §7.0, §8, §20). The engine is answered by `page.route`
 * fixtures; no real account, resume or job is involved. Every name here is fake.
 *
 * The desktop signs in through its own `/desktop/sign-in` screen, so this spec starts from a signed-in account and
 * walks the setup steps the copied Overture screens own.
 */

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

const RESUME_FACTS = {
  current_city: "Toronto",
  current_country: "Canada",
  email: "alex@example.test",
  legal_name: "Alex Example",
  phone: "+1 555 0100",
};

const GAP_ANSWERS: Partial<Record<KeyDetailFactKey, string>> = {
  current_employer: "Northwind Labs",
  languages: "English (fluent)",
  linkedin_url: "https://linkedin.example.test/in/alex",
  notice_period: "Two weeks",
  salary_expectation: "90000",
  sponsorship_required: "No",
  willing_relocate: "No",
  work_auth: "Yes",
};

const DEFAULT_SETTINGS: Settings = {
  dailyLimit: 3,
  dailyLimitEnabled: true,
  guessWhitelist: {
    age18Plus: true,
    howDidYouHear: true,
    preferredName: false,
  },
  keepAwake: false,
  scoreDailyLimit: 10,
  timeZone: "America/Toronto",
};

const BERLIN = { id: "city:de:berlin", kind: "city", name: "Berlin" } as const;

const SEEDED_PROFILE: SearchProfile = {
  active: true,
  backfillDays: 7,
  excludedEmployers: [],
  id: "default",
  places: [BERLIN.id],
  titles: ["backend"],
  workModes: [],
};

interface Seed {
  signedIn: boolean;
  resumeUploaded: boolean;
  gapsDone: boolean;
  planChosen: boolean;
  started: boolean;
  facts: Record<string, string>;
  resumeFactKeys: string[];
  profiles: SearchProfile[];
  settings: Settings;
  factsPutBodies: { facts: Record<string, string> }[];
  profilePutBodies: { profiles: SearchProfile[] }[];
  settingsPutBodies: Settings[];
  resumeCalls: number;
  planCalls: number;
  startCalls: number;
}

/**
 * A fresh-user seed: signed in, nothing uploaded, no facts and default settings.
 * @returns The seed for one test.
 */
function freshSeed(): Seed {
  return {
    facts: {},
    factsPutBodies: [],
    gapsDone: false,
    planCalls: 0,
    planChosen: false,
    profilePutBodies: [],
    profiles: [],
    resumeCalls: 0,
    resumeFactKeys: [],
    resumeUploaded: false,
    settings: { ...DEFAULT_SETTINGS },
    settingsPutBodies: [],
    signedIn: true,
    startCalls: 0,
    started: false,
  };
}

/** A JSON answer body: any object the fixtures send. */
const JsonBodySchema = z.record(z.string(), z.unknown());

type JsonBody = z.infer<typeof JsonBodySchema>;

/**
 * Sends a JSON answer with the CORS headers the loopback origin needs.
 * @param route The intercepted request.
 * @param status The HTTP status.
 * @param body The JSON body.
 * @returns Nothing.
 */
async function answer(
  route: Route,
  status: number,
  body: JsonBody,
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: "application/json",
    headers: {
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,PUT,POST,PATCH,DELETE,OPTIONS",
      "access-control-allow-origin": "*",
    },
    status,
  });
}

/**
 * Where each seeded fact came from, for the profile source chips.
 * @param seed The seed whose facts are shown.
 * @returns One entry per saved fact.
 */
function factEntriesFor(seed: Seed) {
  return Object.keys(seed.facts).map((key) => ({
    key,
    source: seed.resumeFactKeys.includes(key) ? "resume" : "user",
  }));
}

/**
 * Applies a facts write to the seed, the way the engine does: merge the map and mark the gaps step done.
 * @param seed The seed to update.
 * @param facts The accepted facts.
 */
function saveFacts(seed: Seed, facts: Record<string, string>): void {
  for (const [key, value] of Object.entries(facts)) {
    seed.facts[key] = value;
    // The engine records a write with no explicit source as the person's own answer, so the resume chip goes away.
    seed.resumeFactKeys = seed.resumeFactKeys.filter((entry) => entry !== key);
  }

  seed.gapsDone = true;
}

/**
 * Answers the engine's onboarding, facts, targets, matches, settings and account routes from the seed.
 * @param page The page under test.
 * @param seed The seed that the routes read and update.
 * @returns Nothing; routes stay installed for the page.
 */
async function mockEngine(page: Page, seed: Seed): Promise<void> {
  await mockShell(page, {
    extra: async (route, pathname) => {
      const request = route.request();
      const method = request.method();

      if (pathname === "/api/v1/onboarding" && method === "GET") {
        await answer(route, 200, {
          gapsDone: seed.gapsDone,
          planChosen: seed.planChosen,
          preferencesSaved: seed.profiles.length > 0,
          resumeUploaded: seed.resumeUploaded,
          signedIn: seed.signedIn,
          started: seed.started,
        });

        return true;
      }

      if (pathname === "/api/v1/onboarding/signed-in" && method === "POST") {
        seed.signedIn = true;
        await answer(route, 200, { ok: true });

        return true;
      }

      if (pathname === "/api/v1/onboarding/plan" && method === "POST") {
        seed.planCalls += 1;
        seed.planChosen = true;
        await answer(route, 200, { ok: true });

        return true;
      }

      if (pathname === "/api/v1/onboarding/start" && method === "POST") {
        seed.startCalls += 1;
        seed.started = true;
        await answer(route, 200, { ok: true });

        return true;
      }

      if (pathname === "/api/v1/auth/sign-in" && method === "POST") {
        await answer(route, 200, {
          ok: true,
          url: "http://127.0.0.1:8787/sign",
        });

        return true;
      }

      if (pathname === "/api/v1/auth/sign-out" && method === "POST") {
        seed.signedIn = false;
        await answer(route, 200, { ok: true });

        return true;
      }

      if (pathname === "/api/v1/resume" && method === "POST") {
        seed.resumeCalls += 1;
        seed.resumeUploaded = true;
        seed.facts = { ...seed.facts, ...RESUME_FACTS };
        seed.resumeFactKeys = Object.keys(RESUME_FACTS);
        await answer(route, 200, {
          facts: RESUME_FACTS,
          filename: "resume.pdf",
          lines: [
            "Built a deployment pipeline used by four teams.",
            "Led an on-call rota of six engineers.",
          ],
        });

        return true;
      }

      if (pathname === "/api/v1/facts" && method === "GET") {
        await answer(route, 200, {
          entries: factEntriesFor(seed),
          facts: seed.facts,
        });

        return true;
      }

      if (pathname === "/api/v1/facts" && method === "PUT") {
        const body = z
          .object({ facts: z.record(z.string(), z.string()) })
          .parse(request.postDataJSON());

        seed.factsPutBodies.push(body);
        saveFacts(seed, body.facts);
        await answer(route, 200, {
          entries: factEntriesFor(seed),
          facts: seed.facts,
        });

        return true;
      }

      if (pathname === "/api/v1/question-bank" && method === "GET") {
        await answer(route, 200, { entries: [] });

        return true;
      }

      if (pathname === "/api/v1/places" && method === "GET") {
        await answer(route, 200, { places: [BERLIN] });

        return true;
      }

      if (pathname === "/api/v1/matches/count" && method === "POST") {
        await answer(route, 200, { count: 2 });

        return true;
      }

      if (pathname === "/api/v1/search-profiles" && method === "GET") {
        await answer(route, 200, { profiles: seed.profiles });

        return true;
      }

      if (pathname === "/api/v1/search-profiles" && method === "PUT") {
        const body = SearchProfilesSchema.parse(request.postDataJSON());

        seed.profilePutBodies.push(body);
        seed.profiles = body.profiles;
        await answer(route, 200, { profiles: seed.profiles });

        return true;
      }

      if (pathname === "/api/v1/matches/preview" && method === "GET") {
        await answer(route, 200, {
          matches: [
            {
              company: "Example Labs",
              id: "job_1",
              place: "Berlin",
              score: 91,
              title: "Backend engineer",
            },
            {
              company: "Sample Works",
              id: "job_2",
              place: null,
              score: 84,
              title: "Platform engineer",
            },
          ],
        });

        return true;
      }

      if (pathname === "/api/v1/settings" && method === "GET") {
        await answer(route, 200, seed.settings);

        return true;
      }

      if (pathname === "/api/v1/settings" && method === "PUT") {
        const body = SettingsSchema.parse(request.postDataJSON());

        seed.settingsPutBodies.push(body);
        seed.settings = body;
        await answer(route, 200, body);

        return true;
      }

      return false;
    },
  });
}

/**
 * Sets the theme before the app loads, so screenshots are taken in the mode named.
 * @param page The page under test.
 * @param theme The theme to apply.
 * @returns Nothing.
 */
async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

/**
 * Fails when the page is wider than the viewport, which is what a clipped or overflowing layout looks like.
 * @param page The page under test.
 * @returns Nothing.
 */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Fills every gap field the resume left empty, one at a time, because each fill re-renders the form with the answers
 * so far.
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
      await field.fill(GAP_ANSWERS[key] ?? "Example answer");
    }
  }

  await fillMissingGaps(page, index + 1);
}

test.describe("onboarding and profile", () => {
  test("a fresh person walks setup from the resume to the first matches", async ({
    page,
  }) => {
    test.setTimeout(120_000);

    const seed = freshSeed();

    await mockEngine(page, seed);

    await page.goto("/onboarding");
    await expect(page).toHaveURL(/\/onboarding\/resume$/u);

    // Step 1 — one PDF. Nothing continues until the engine has read it.
    await expect(
      page.getByRole("heading", { name: "Upload your resume" }),
    ).toBeVisible();

    const resumeContinue = page.getByRole("button", { name: "Continue" });

    await expect(resumeContinue).toBeDisabled();

    await page.locator('input[type="file"]').setInputFiles({
      buffer: Buffer.from("%PDF-1.4 fixture"),
      mimeType: "application/pdf",
      name: "resume.pdf",
    });

    await expect(page.getByText("resume.pdf")).toBeVisible();
    await expect(
      page.getByText(
        "Stored unchanged. Employers receive the exact PDF file you upload.",
      ),
    ).toBeVisible();
    await expect(resumeContinue).toBeEnabled({ timeout: 15_000 });

    await resumeContinue.click();
    await expect(page).toHaveURL(/\/onboarding\/gaps$/u);

    // Step 2 — the facts the resume gave us are pre-filled; the rest are the person's answers.
    await expect(
      page.getByLabel(KEY_DETAIL_FACT_LABELS.legal_name),
    ).toHaveValue("Alex Example");
    await expect(page.getByLabel(KEY_DETAIL_FACT_LABELS.email)).toHaveValue(
      "alex@example.test",
    );
    await expect(
      page.getByLabel(KEY_DETAIL_FACT_LABELS.linkedin_url),
    ).toHaveValue("");

    await fillMissingGaps(page);

    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page).toHaveURL(/\/onboarding\/targets$/u);

    const gapSave = seed.factsPutBodies.at(-1);

    // The save merges the resume's facts with the typed answers, so every one is reusable later.
    expect(gapSave?.facts).toMatchObject({
      email: "alex@example.test",
      legal_name: "Alex Example",
      notice_period: "Two weeks",
      work_auth: "Yes",
    });

    // Step 3 — roles and places. A role category and one place are enough to see matches.
    await expect(
      page.getByRole("heading", { name: "Job preferences" }),
    ).toBeVisible();

    await page.locator("#onboarding-category").click();
    await page.getByRole("option", { name: "Backend" }).click();

    await page.locator("#w-locations").click();
    await page
      .getByPlaceholder("Search cities or remote regions...")
      .fill("Berlin");
    await page.getByRole("option", { name: /^Berlin/u }).click();

    await expect(page.getByTestId("onboarding-targets-status")).toHaveText(
      "2 open roles match",
    );

    expect(seed.profiles.at(-1)?.titles).toContain("backend");
    expect(seed.profiles.at(-1)?.places).toContain(BERLIN.id);

    await page.getByRole("button", { name: "See my matches" }).click();
    await expect(page).toHaveURL(/\/onboarding\/matches$/u);

    // Step 4 — the matches, then the free-trial card. Nothing is prepared until the person agrees and confirms.
    await expect(page.getByText("Backend engineer")).toBeVisible();
    await expect(page.getByText("Example Labs")).toBeVisible();

    await page
      .getByRole("button", { name: "Start my 3 free applications" })
      .click();

    const trial = page.getByRole("dialog");

    await expect(
      trial.getByRole("heading", {
        name: "Your first 3 applications are free",
      }),
    ).toBeVisible();

    const consent = trial.getByRole("checkbox");

    await expect(consent).not.toBeChecked();
    await expect(
      page.getByText("Check the box above to agree and continue."),
    ).toBeVisible();

    // Agreeing is the person's own act; the desktop has no card route, so it says so instead of pretending.
    await consent.check();
    await trial.getByRole("button", { name: "Continue for free" }).click();

    await expect(trial.getByRole("alert")).toHaveText(
      "Could not complete the confirmation. Try again in a moment.",
    );
    expect(seed.startCalls).toBe(0);
  });

  test("Back from the gaps step shows the resume already uploaded", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };
    seed.resumeFactKeys = Object.keys(RESUME_FACTS);

    await mockEngine(page, seed);
    await page.goto("/onboarding/gaps");

    await expect(
      page.getByLabel(KEY_DETAIL_FACT_LABELS.legal_name),
    ).toBeVisible();
    await page.getByRole("link", { name: "Back to resume" }).click();

    await expect(page).toHaveURL(/\/onboarding\/resume$/u);
    await expect(page.getByText("PDF verified")).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
    expect(seed.resumeCalls).toBe(0);
  });

  test("an upload the engine refuses explains itself and lets the same file be picked again", async ({
    page,
  }) => {
    const seed = freshSeed();

    await mockEngine(page, seed);
    await page.goto("/onboarding/resume");

    await page.route("**/api/v1/resume", async (route) => {
      await route.fulfill({
        body: JSON.stringify({
          error: {
            code: "resume_unreadable",
            message: "the PDF has no text layer",
          },
        }),
        contentType: "application/json",
        status: 400,
      });
    });

    const scan = {
      buffer: Buffer.from("%PDF-1.4 fixture scan"),
      mimeType: "application/pdf",
      name: "scan.pdf",
    };

    await page.locator('input[type="file"]').setInputFiles(scan);

    await expect(page.getByRole("alert")).toHaveText(
      "Upload failed. Please select a valid PDF under 10 MB.",
      { timeout: 10_000 },
    );
    // The input is cleared, so choosing the same file again fires a fresh read.
    expect(
      await page
        .locator('input[type="file"]')
        .evaluate((element) =>
          element instanceof HTMLInputElement ? element.files?.length : -1,
        ),
    ).toBe(0);

    await page.unroute("**/api/v1/resume");
    await page.locator('input[type="file"]').setInputFiles(scan);

    await expect(page.getByText("scan.pdf")).toBeVisible();
    expect(seed.resumeCalls).toBe(1);
  });

  test("Saved answers shows the confirmed facts and saves an edit", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.facts = { ...RESUME_FACTS };
    seed.gapsDone = true;
    seed.resumeFactKeys = Object.keys(RESUME_FACTS);
    seed.resumeUploaded = true;
    seed.started = true;

    await mockEngine(page, seed);
    await page.goto("/profile/details");

    await expect(
      page.getByRole("heading", { name: "Your saved answers" }),
    ).toBeVisible();
    await expect(page.getByText("Alex Example")).toBeVisible();
    await expect(page.getByText("From your resume").first()).toBeVisible();

    await page
      .getByRole("button", { name: "Edit: First and last name" })
      .click();
    await page
      .getByRole("textbox", { name: "First and last name" })
      .fill("Alex Updated");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect.poll(() => seed.facts.legal_name).toBe("Alex Updated");
    await expect(page.getByText("Alex Updated")).toBeVisible();
    // The edit is the person's own answer, so the chip stops saying it came from the resume.
    expect(seed.resumeFactKeys).not.toContain("legal_name");
  });

  test("Job preferences keeps the saved roles and places and saves a new one", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.profiles = [{ ...SEEDED_PROFILE }];
    seed.started = true;

    await mockEngine(page, seed);
    await page.goto("/profile/preferences");

    await expect(page.getByRole("button", { name: "Backend" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove Berlin" }),
    ).toBeVisible();
    await expect(page.getByTestId("targets-matched-count")).toHaveText("2");

    await page.locator("#profile-category").click();
    await page.getByRole("option", { name: "Frontend" }).click();
    await page.getByRole("button", { name: "Save preferences" }).click();

    await expect
      .poll(() => seed.profiles.at(-1)?.titles ?? [])
      .toEqual(["backend", "frontend"]);
  });

  test("Account keeps the mailbox card honest when the inbox surface is off", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.facts = { ...RESUME_FACTS };
    seed.resumeFactKeys = Object.keys(RESUME_FACTS);

    await mockEngine(page, seed);
    await page.goto("/profile/account");

    await expect(
      page.getByRole("heading", { name: "Account Settings", level: 1 }),
    ).toBeVisible();

    // The desktop switches the Inbox surface off, so the forwarding and apply-address cards say they could not load
    // instead of inventing an address (`docs/SPEC.md` §2, `desktop-features.ts`).
    await expect(
      page.getByText("We could not read your apply address. Try again."),
    ).toBeVisible();
    await expect(
      page.getByText("The Inbox could not be loaded."),
    ).toBeVisible();
    await expect(
      page.locator("#main-content").getByText("reviewer@example.test"),
    ).toBeVisible();
  });

  test("Account saves a language and the time zone", async ({ page }) => {
    const seed = freshSeed();

    await mockEngine(page, seed);
    await page.goto("/profile/account");

    const languages = page.getByTestId("settings-posting-languages-row");

    await languages.getByRole("button", { name: "French" }).click();

    await expect.poll(() => seed.settingsPutBodies.length).toBeGreaterThan(0);
    expect(seed.settingsPutBodies.at(-1)?.timeZone).toBe("America/Toronto");
    await expect.poll(() => seed.facts.languages).toBe("fr");

    await page.getByLabel("Time zone").selectOption("Europe/Berlin");

    await expect
      .poll(() => seed.settingsPutBodies.at(-1)?.timeZone)
      .toBe("Europe/Berlin");
  });

  for (const theme of ["light", "dark"] as const) {
    for (const width of [390, 1280]) {
      test(`captures setup and account at ${String(width)}px, ${theme}`, async ({
        page,
      }) => {
        const seed = freshSeed();

        seed.resumeUploaded = true;
        seed.facts = { ...RESUME_FACTS, ...GAP_ANSWERS };
        seed.profiles = [{ ...SEEDED_PROFILE }];

        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await page.setViewportSize({ height: width <= 390 ? 844 : 900, width });
        await useTheme(page, theme);
        await mockEngine(page, seed);

        await page.goto("/onboarding/gaps");
        await expect(
          page.getByLabel(KEY_DETAIL_FACT_LABELS.legal_name),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, `gaps-${String(width)}-${theme}.png`),
        });

        await page.goto("/profile/account");
        await expect(
          page.getByRole("heading", { name: "Account Settings", level: 1 }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await page.screenshot({
          fullPage: true,
          path: join(SCREENSHOT_DIR, `account-${String(width)}-${theme}.png`),
        });
      });
    }
  }
});
