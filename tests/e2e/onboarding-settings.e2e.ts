import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import {
  factLabels,
  FACT_KEYS,
  SearchProfilesSchema,
  SettingsSchema,
} from "@overture/shared";
import type { FactValues } from "@overture/shared";

import { z } from "zod";

import { ACCOUNT_TABS } from "../../web/src/components/settings/account-tabs.ts";

/** The Profile hub's sub-pages, each opened from the hub in its own test. */
const PROFILE_PAGE_TESTS = [
  {
    label: "Resume & Cover Letter",
    path: "/profile/resume",
    heading: "Resume & Cover Letter",
  },
  {
    label: "Job Preferences",
    path: "/profile/preferences",
    heading: "Job Preferences",
  },
  {
    label: "Saved answers",
    path: "/profile/answers",
    heading: "Saved answers",
  },
  {
    label: "Plan & Billing",
    path: "/profile/billing",
    heading: "Plan & Billing",
  },
  {
    label: "Account Settings",
    path: "/profile/account",
    heading: "Account Settings",
  },
] as const;

/**
 * A fresh user walks onboarding Steps 1–5, the recovery prompt and Settings, in a real browser, against a seeded
 * engine and server (`docs/SPEC.md` §20). The engine and server are answered by `page.route` fixtures; no real
 * account, resume or job is involved. Every name here is fake.
 */

const ENGINE = "http://127.0.0.1:4777";

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

const SERVER = "http://127.0.0.1:8787";

const PASSPHRASE = "correct horse battery";

interface Seed {
  signedIn: boolean;
  resumeUploaded: boolean;
  gapsDone: boolean;
  preferencesSaved: boolean;
  planChosen: boolean;
  started: boolean;
  facts: FactValues;
  savedSettings: z.infer<typeof SettingsSchema> | null;
  profiles: z.infer<typeof SearchProfilesSchema>["profiles"];
  settingsPutBodies: z.infer<typeof SettingsSchema>[];
  profilePutBodies: z.infer<typeof SearchProfilesSchema>[];
  factsPutBodies: z.infer<typeof FactsBodySchema>[];
  userFactKeys: string[];
  matchCountCalls: number;
}

/**
 * A fresh-user seed: nothing done, no facts, default settings.
 * @returns The seed for one test.
 */
function freshSeed(): Seed {
  return {
    signedIn: false,
    resumeUploaded: false,
    gapsDone: false,
    preferencesSaved: false,
    planChosen: false,
    started: false,
    facts: {},
    savedSettings: null,
    profiles: [],
    settingsPutBodies: [],
    profilePutBodies: [],
    factsPutBodies: [],
    userFactKeys: [],
    matchCountCalls: 0,
  };
}

const RESUME_FACTS = {
  legal_name: "Alex Example",
  email: "alex@example.test",
  phone: "+1 555 0100",
  current_job_title: "Platform engineer",
  current_city: "Toronto",
  current_country: "Canada",
  street_address_line1: "123 Sample Street",
  street_address_line2: "Suite 400",
  postal_code: "M5V 2T6",
  state_region: "ON",
};

const RESUME_LINES = [
  "Built a deployment pipeline used by four teams.",
  "Led an on-call rota of six engineers.",
];

const GAP_ANSWERS = {
  linkedin_url: "https://linkedin.example.test/in/alex",
  work_auth: "Authorized to work",
  salary_expectation: "90000",
  earliest_start: "Two weeks",
  notice_period: "Two weeks",
  eeo_gender: "Prefer not to say",
  eeo_race_ethnicity: "Prefer not to say",
  eeo_hispanic_latino: "Prefer not to say",
  eeo_veteran: "Prefer not to say",
  eeo_disability: "Prefer not to say",
} as const;

const FactsBodySchema = z.object({
  facts: z.partialRecord(z.enum(FACT_KEYS), z.string()),
});

const EEO_KEYS = [
  "eeo_gender",
  "eeo_race_ethnicity",
  "eeo_hispanic_latino",
  "eeo_veteran",
  "eeo_disability",
] as const;

const PREFER_NOT_TO_SAY = "prefer_not_to_say";

const DEFAULT_SETTINGS = {
  dailyLimitEnabled: true,
  dailyLimit: 3,
  guessWhitelist: {
    howDidYouHear: true,
    preferredName: false,
    age18Plus: true,
  },
  keepAwake: false,
  timeZone: "UTC",
};

/**
 * Where each seeded fact came from, for the Settings source chips.
 * @param seed The seed whose facts are shown.
 * @returns One entry per fact key.
 */
function factEntriesFor(seed: Seed) {
  return Object.keys(seed.facts).map((key) => ({
    key,
    source:
      seed.userFactKeys.includes(key) || !(key in RESUME_FACTS)
        ? "user"
        : "resume",
  }));
}

/**
 * Answers the engine's onboarding, settings and profile routes from the seed.
 * @param page The page under test.
 * @param seed The seed that the routes read and update.
 * @returns Nothing; routes stay installed for the page.
 */
async function mockEngine(page: Page, seed: Seed): Promise<void> {
  await page.route(`${ENGINE}/**`, async (route) => {
    await handleEngine(route, seed);
  });
  await page.route(`${SERVER}/**`, async (route) => {
    await handleServer(route, seed);
  });
}

/** A JSON answer body: any object the fixtures send. */
type JsonBody = z.infer<typeof JsonBodySchema>;

const JsonBodySchema = z.record(z.string(), z.unknown());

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
    status,
    contentType: "application/json",
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,PUT,POST,PATCH,DELETE,OPTIONS",
    },
    body: JSON.stringify(body),
  });
}

/**
 * The engine's routes, as the contract in `/shared` and the onboarding client describe them.
 * @param route The intercepted request.
 * @param seed The seed to read and update.
 * @returns Nothing.
 */
async function handleEngine(route: Route, seed: Seed): Promise<void> {
  const request = route.request();
  const url = new URL(request.url());
  const { pathname } = url;
  const method = request.method();

  if (method === "OPTIONS") {
    await answer(route, 204, {});

    return;
  }

  if (pathname === "/api/v1/auth/sign-in" && method === "POST") {
    await answer(route, 200, {
      ok: true,
      url: "http://127.0.0.1:8787/desktop/sign-in?state=fixture&challenge=fixture&port=47831",
    });

    return;
  }

  if (pathname === "/api/v1/auth/sign-out" && method === "POST") {
    seed.signedIn = false;
    await answer(route, 200, { ok: true });

    return;
  }

  if (pathname === "/api/v1/me" && method === "GET") {
    if (!seed.signedIn) {
      await answer(route, 401, { error: { code: "signed_out", message: "" } });

      return;
    }

    await answer(route, 200, {
      user: {
        id: "user_fixture",
        email: "fixture@example.test",
        name: "Fixture User",
      },
      plan: "owner",
      limits: {
        applications: null,
        periodDays: null,
        dailyCap: null,
        dailyLimitEditable: true,
      },
      usedToday: 0,
      usedPeriod: 0,
      aiBudgetLeftMicros: 1_000_000,
    });

    return;
  }

  if (pathname === "/api/v1/onboarding" && method === "GET") {
    await answer(route, 200, {
      signedIn: seed.signedIn,
      resumeUploaded: seed.resumeUploaded,
      gapsDone: seed.gapsDone,
      preferencesSaved: seed.preferencesSaved,
      planChosen: seed.planChosen,
      started: seed.started,
    });

    return;
  }

  if (pathname === "/api/v1/resume" && method === "POST") {
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };
    await answer(route, 200, { facts: RESUME_FACTS, lines: RESUME_LINES });

    return;
  }

  if (pathname === "/api/v1/facts" && method === "GET") {
    await answer(route, 200, {
      entries: factEntriesFor(seed),
      facts: seed.facts,
    });

    return;
  }

  if (pathname === "/api/v1/facts" && method === "PUT") {
    const body = FactsBodySchema.parse(request.postDataJSON());

    seed.factsPutBodies.push(body);
    seed.facts = { ...seed.facts, ...body.facts };

    for (const key of Object.keys(body.facts)) {
      if (!seed.userFactKeys.includes(key)) {
        seed.userFactKeys.push(key);
      }
    }

    seed.gapsDone = true;
    await answer(route, 200, {
      entries: factEntriesFor(seed),
      facts: seed.facts,
    });

    return;
  }

  if (pathname === "/api/v1/places" && method === "GET") {
    await answer(route, 200, {
      places: [{ id: "city:de:berlin", name: "Berlin", kind: "city" }],
    });

    return;
  }

  if (pathname === "/api/v1/matches/count" && method === "POST") {
    seed.matchCountCalls += 1;
    await answer(route, 200, { count: 12 });

    return;
  }

  if (pathname === "/api/v1/search-profiles" && method === "PUT") {
    const body = SearchProfilesSchema.parse(request.postDataJSON());

    seed.profilePutBodies.push(body);
    seed.profiles = body.profiles;
    seed.preferencesSaved = true;
    await answer(route, 200, { profiles: body.profiles });

    return;
  }

  if (pathname === "/api/v1/search-profiles" && method === "GET") {
    await answer(route, 200, { profiles: seed.profiles });

    return;
  }

  if (pathname === "/api/v1/matches/preview" && method === "GET") {
    await answer(route, 200, {
      matches: [
        {
          id: "job_1",
          title: "Backend engineer",
          company: "Example Labs",
          place: "Fixture City",
          score: 91,
        },
        {
          id: "job_2",
          title: "Platform engineer",
          company: "Sample Works",
          place: null,
          score: 84,
        },
      ],
    });

    return;
  }

  if (pathname === "/api/v1/onboarding/signed-in" && method === "POST") {
    seed.signedIn = true;
    await answer(route, 200, { ok: true });

    return;
  }

  if (pathname === "/api/v1/onboarding/plan" && method === "POST") {
    seed.planChosen = true;
    await answer(route, 200, { ok: true });

    return;
  }

  if (pathname === "/api/v1/billing" && method === "GET") {
    // The real server answers 503 with no Stripe configuration (`§11.2`), which the engine reports as
    // `server_unreachable`; the plan step then offers the trial.
    await answer(route, 503, {
      error: "server_unreachable",
      message: "the Overture account server could not be reached",
    });

    return;
  }

  if (pathname === "/api/v1/onboarding/start" && method === "POST") {
    seed.started = true;
    await answer(route, 200, { ok: true });

    return;
  }

  if (pathname === "/api/v1/recovery/export" && method === "POST") {
    await answer(route, 200, {
      path: "/fixture/overture-recovery.overture-recovery",
    });

    return;
  }

  if (pathname === "/api/v1/settings" && method === "GET") {
    await answer(route, 200, seed.savedSettings ?? DEFAULT_SETTINGS);

    return;
  }

  if (pathname === "/api/v1/settings" && method === "PUT") {
    const body = SettingsSchema.parse(request.postDataJSON());

    seed.settingsPutBodies.push(body);
    seed.savedSettings = body;
    await answer(route, 200, body);

    return;
  }

  if (pathname === "/api/v1/mail-account" && method === "GET") {
    // A fresh account has no mailbox; the card must show its empty state, not an error.
    await answer(route, 200, { configured: false, host: null, user: null });

    return;
  }

  if (pathname === "/api/v1/question-bank" && method === "GET") {
    await answer(route, 200, { entries: [] });

    return;
  }

  if (pathname === "/api/v1/diagnostics" && method === "POST") {
    await answer(route, 200, { path: "/fixture/diagnostics.zip" });

    return;
  }

  await answer(route, 404, { error: "not_mocked", pathname });
}

/**
 * The server's account route: 401 until the browser sign-in finishes, then the signed-in account.
 * @param route The intercepted request.
 * @param seed The seed that says whether the user has signed in.
 * @returns Nothing.
 */
async function handleServer(route: Route, seed: Seed): Promise<void> {
  const { pathname } = new URL(route.request().url());

  if (route.request().method() === "OPTIONS") {
    await answer(route, 204, {});

    return;
  }

  if (pathname === "/v1/me") {
    if (!seed.signedIn) {
      await answer(route, 401, { error: "signed_out" });

      return;
    }

    await answer(route, 200, {
      user: {
        id: "user_fixture",
        email: "fixture@example.test",
        name: "Fixture User",
      },
      plan: "owner",
      limits: {
        applications: null,
        periodDays: null,
        dailyCap: null,
        dailyLimitEditable: true,
      },
      usedToday: 0,
      usedPeriod: 0,
      aiBudgetLeftMicros: 1_000_000,
    });

    return;
  }

  await answer(route, 404, { error: "not_mocked", pathname });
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

test.describe("onboarding and settings", () => {
  test("paints the Settings heading before its heavy sections load", async ({
    page,
  }) => {
    // A cold route chunk used to hold the whole screen blank. The heading is the shell; the sections that need
    // the account, preferences, bank, mail and diagnostics may arrive after it.
    await page.route(
      "**/src/components/settings/preferences-section.tsx*",
      async (route) => {
        await new Promise((resolve) => {
          setTimeout(resolve, 4000);
        });
        await route.continue();
      },
    );

    await page.goto("/profile/answers");

    await expect(
      page.getByRole("heading", { name: "Saved answers", level: 1 }),
    ).toBeVisible({ timeout: 2500 });
  });

  test("Back and Forward keep the saved onboarding answers", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.gapsDone = true;
    seed.facts = { ...RESUME_FACTS, ...GAP_ANSWERS };
    seed.profiles = [
      {
        active: true,
        backfillDays: 7,
        excludedEmployers: [],
        id: "default",
        places: ["city:de:berlin"],
        titles: ["Software Engineer (general)"],
        workModes: ["remote"],
      },
    ];

    await mockEngine(page, seed);
    await page.goto("/onboarding/preferences");

    const role = page.getByRole("checkbox", {
      name: "Software Engineer (general)",
    });

    await expect(role).toBeChecked();
    await expect(
      page.getByRole("button", { name: "Remove Berlin" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remote", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // The Back control returns to the gaps step, which reloads the saved facts.
    await page.getByRole("link", { name: "Back" }).click();
    await expect(page).toHaveURL(/\/onboarding\/gaps$/u);
    await expect(page.getByLabel(factLabels.legal_name)).toHaveValue(
      "Alex Example",
    );

    // Continuing reloads the saved profile, so the picks are still selected.
    await page.getByTestId("gaps-submit").click();
    await expect(page).toHaveURL(/\/onboarding\/preferences$/u);
    await expect(role).toBeChecked();

    // A step transition is a history entry, so browser Back from the plan returns to the saved picks.
    await page.getByTestId("preferences-submit").click();
    await expect(page).toHaveURL(/\/onboarding\/plan$/u);
    await page.goBack();
    await expect(page).toHaveURL(/\/onboarding\/preferences$/u);
    await expect(role).toBeChecked();
    await page.goForward();
    await expect(page).toHaveURL(/\/onboarding\/plan$/u);
  });

  test("Back from the gaps step shows the resume already read", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;

    await mockEngine(page, seed);
    await page.goto("/onboarding/resume");
    await page.getByTestId("resume-file").setInputFiles({
      buffer: Buffer.from("%PDF-1.4 fixture"),
      mimeType: "application/pdf",
      name: "resume.pdf",
    });

    await expect(page.getByText(RESUME_LINES[0] ?? "")).toBeVisible();
    await page.getByTestId("resume-continue").click();
    await expect(page).toHaveURL(/\/onboarding\/gaps$/u);

    await page.getByRole("link", { name: "Back" }).click();
    await expect(page).toHaveURL(/\/onboarding\/resume$/u);
    await expect(page.getByText(RESUME_LINES[0] ?? "")).toBeVisible();
    await expect(page.getByTestId("resume-continue")).toBeEnabled();
  });

  test("explains a scanned PDF and lets the same file be retried", async ({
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

    await page.getByTestId("resume-file").setInputFiles(scan);

    // A scan has no text layer, so the message says so instead of claiming the same file can be retried as-is.
    await expect(page.getByRole("alert")).toContainText("no readable text", {
      timeout: 5000,
    });
    // The input is cleared, so choosing the same file again fires a fresh read.
    expect(
      await page
        .getByTestId("resume-file")
        .evaluate((element) =>
          element instanceof HTMLInputElement ? element.files?.length : -1,
        ),
    ).toBe(0);

    await page.unroute("**/api/v1/resume");
    await page.getByTestId("resume-file").setInputFiles(scan);

    await expect(page.getByText(RESUME_LINES[0] ?? "")).toBeVisible();
  });

  test("a fresh account sees the empty mailbox state, not an error", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };

    await mockEngine(page, seed);
    await page.goto("/profile/account/mail");

    await expect(page.getByText("No mailbox connected yet.")).toBeVisible();
    await expect(
      page.getByText("The mailbox setting did not load."),
    ).toHaveCount(0);
  });

  test("Prefer not to say is a pressed toggle that fills the answer", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };

    await mockEngine(page, seed);
    await page.goto("/onboarding/gaps");

    const prefer = page.getByRole("button", {
      name: "Prefer not to say for Gender",
    });

    await expect(prefer).toHaveAttribute("aria-pressed", "false");
    await prefer.click();
    await expect(prefer).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#fact-eeo_gender")).toHaveValue(
      PREFER_NOT_TO_SAY,
    );

    // A toggle that is already pressed answers the question; pressing again clears it.
    await prefer.click();
    await expect(prefer).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#fact-eeo_gender")).toHaveValue("");
  });

  test("Settings keeps the role list behind a summary until Edit", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };
    seed.profiles = [
      {
        active: true,
        backfillDays: 7,
        excludedEmployers: [],
        id: "default",
        places: ["city:de:berlin"],
        titles: ["Software Engineer (general)"],
        workModes: ["remote"],
      },
    ];

    await mockEngine(page, seed);
    await page.goto("/profile/preferences");

    const role = page.getByRole("checkbox", {
      name: "Software Engineer (general)",
    });

    await expect(
      page
        .getByRole("list", { name: "Roles" })
        .getByText("Software Engineer (general)"),
    ).toBeVisible();
    await expect(role).toHaveCount(0);

    await page.getByRole("button", { name: "Edit roles" }).click();
    await expect(role).toBeVisible();
    await expect(role).toBeChecked();

    await page.getByRole("button", { name: "Done" }).click();
    await expect(role).toHaveCount(0);
  });

  test("the Profile hub, Your details and Account Settings groups are their own pages", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };

    await mockEngine(page, seed);
    await page.goto("/settings");

    await expect(page).toHaveURL(/\/profile\/answers$/u);
    await expect(
      page.getByRole("heading", { name: "Saved answers", level: 1 }),
    ).toBeVisible();

    await page.goto("/profile/account");

    await expect(page).toHaveURL(/\/profile\/account\/mail$/u);

    const groups = page.getByRole("group", { name: "Account settings tabs" });

    await groups.getByRole("button", { name: "Security & sessions" }).click();

    await expect(page).toHaveURL(/\/profile\/account\/security$/u);
    await expect(
      groups.getByRole("button", { name: "Security & sessions" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  for (const hubPage of PROFILE_PAGE_TESTS) {
    test(`the Profile hub opens ${hubPage.label} at ${hubPage.path}`, async ({
      page,
    }) => {
      const seed = freshSeed();

      seed.signedIn = true;
      seed.resumeUploaded = true;
      seed.facts = { ...RESUME_FACTS };

      await page.setViewportSize({ height: 844, width: 390 });
      await mockEngine(page, seed);
      await page.goto("/profile");

      await page
        .getByRole("navigation", { name: "Profile pages" })
        .getByRole("link", { name: hubPage.label, exact: true })
        .click();

      await expect(page).toHaveURL(new RegExp(`${hubPage.path}$`, "u"));
      await expect(
        page.getByRole("heading", { name: hubPage.heading, level: 1 }),
      ).toBeVisible();
    });
  }

  for (const tab of ACCOUNT_TABS) {
    test(`Account Settings group ${tab.label} opens from its button at /profile/account/${tab.slug}`, async ({
      page,
    }) => {
      const seed = freshSeed();

      seed.signedIn = true;
      seed.resumeUploaded = true;
      seed.facts = { ...RESUME_FACTS };

      await mockEngine(page, seed);
      await page.goto("/profile/account");

      const groups = page.getByRole("group", { name: "Account settings tabs" });

      await groups
        .getByRole("button", { name: tab.label, exact: true })
        .click();

      const pattern = new RegExp(`/profile/account/${tab.slug}$`, "u");

      await expect(page).toHaveURL(pattern);
      await expect(
        groups.getByRole("button", { name: tab.label, exact: true }),
      ).toHaveAttribute("aria-pressed", "true");

      await page.reload();
      await expect(page).toHaveURL(pattern);
    });
  }

  test("the desktop sidebar background runs the full page", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };

    await page.setViewportSize({ width: 1280, height: 900 });
    await mockEngine(page, seed);
    await page.goto("/onboarding/gaps");
    await expect(page.getByLabel(factLabels.legal_name)).toBeVisible();

    // Overture's sidebar is a fixed column that always spans the window, however long the page scrolls.
    const sidebar = await page
      .locator("[data-shell-sidebar]")
      .evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        position: globalThis.getComputedStyle(element).position,
        viewport: globalThis.innerHeight,
      }));

    expect(sidebar.position).toBe("fixed");
    expect(sidebar.height).toBeGreaterThanOrEqual(sidebar.viewport - 1);
  });

  test("Settings shows the confirmed facts and saves an edit", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };

    await mockEngine(page, seed);
    await page.goto("/settings");

    await expect(
      page.getByRole("heading", { name: "Your saved answers", level: 2 }),
    ).toBeVisible();
    await expect(page.getByText("Alex Example")).toBeVisible();
    await expect(page.getByText("From your resume").first()).toBeVisible();

    await page.getByRole("button", { name: "Edit Legal name" }).click();
    await page.getByLabel("Legal name").fill("Alex Updated");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect.poll(() => seed.facts.legal_name).toBe("Alex Updated");
    expect(seed.userFactKeys).toContain("legal_name");
    await expect(page.getByText("Alex Updated")).toBeVisible();
  });

  test("Settings shows the optional address facts and saves an edit", async ({
    page,
  }) => {
    const seed = freshSeed();

    seed.signedIn = true;
    seed.resumeUploaded = true;
    seed.facts = { ...RESUME_FACTS };

    await mockEngine(page, seed);
    await page.goto("/settings");

    await expect(page.getByText("123 Sample Street")).toBeVisible();
    await expect(page.getByText("Suite 400")).toBeVisible();
    await expect(page.getByText("M5V 2T6")).toBeVisible();
    await expect(page.getByText("ON", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Edit Postal / ZIP code" }).click();
    await page.getByLabel("Postal / ZIP code").fill("M5V 3A8");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect.poll(() => seed.facts.postal_code).toBe("M5V 3A8");
    expect(seed.userFactKeys).toContain("postal_code");
    await expect(page.getByText("M5V 3A8")).toBeVisible();
  });

  test("a fresh user completes onboarding Steps 1–6, then changes Settings", async ({
    page,
  }) => {
    const seed = freshSeed();

    await useTheme(page, "light");
    await mockEngine(page, seed);
    await page.goto("/");

    // Step 1: sign in. The browser opens; the server flips to signed-in and the step moves on.
    await expect(
      page.getByRole("heading", { name: "Sign in with Google" }),
    ).toBeVisible();

    seed.signedIn = true;
    await page.getByTestId("google-sign-in").click();

    await expect(page).toHaveURL(/\/onboarding\/resume$/u);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

    // Step 2: one PDF. The facts and numbered lines appear, and Continue unlocks.
    await expect(page.getByTestId("resume-continue")).toBeDisabled();

    await page.getByTestId("resume-file").setInputFiles({
      name: "resume.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 fixture"),
    });

    await expect(
      page.getByText("Built a deployment pipeline used by four teams."),
    ).toBeVisible();
    await expect(page.getByText("alex@example.test")).toBeVisible();

    await page.getByTestId("resume-continue").click();

    // Step 3: the facts the resume found are shown, pre-filled and editable; only the rest is blank.
    await expect(page).toHaveURL(/\/onboarding\/gaps$/u);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page.getByLabel(factLabels.legal_name)).toHaveValue(
      "Alex Example",
    );
    await expect(page.getByLabel(factLabels.email)).toHaveValue(
      "alex@example.test",
    );
    await expect(page.getByLabel(factLabels.linkedin_url)).toHaveValue("");

    await page
      .getByLabel(factLabels.linkedin_url)
      .fill(GAP_ANSWERS.linkedin_url);
    await page.getByLabel(factLabels.work_auth).fill(GAP_ANSWERS.work_auth);
    await page
      .getByLabel(factLabels.salary_expectation)
      .fill(GAP_ANSWERS.salary_expectation);
    await page
      .getByLabel(factLabels.earliest_start)
      .fill(GAP_ANSWERS.earliest_start);
    await page
      .getByLabel(factLabels.notice_period)
      .fill(GAP_ANSWERS.notice_period);
    await page.getByLabel(factLabels.willing_relocate).selectOption("no");
    await page.getByLabel(factLabels.sponsorship_required).selectOption("no");

    await Promise.all(
      EEO_KEYS.map(async (key) =>
        page
          .getByRole("textbox", { name: factLabels[key] })
          .fill(PREFER_NOT_TO_SAY),
      ),
    );

    await page.getByTestId("gaps-submit").click();

    // Step 4: preferences, with a live count of matching jobs.
    await expect(page).toHaveURL(/\/onboarding\/preferences$/u);

    // The save carried the resume's facts as confirmed answers, so they are still editable later.
    expect(seed.factsPutBodies.at(-1)?.facts).toMatchObject({
      email: "alex@example.test",
      legal_name: "Alex Example",
      linkedin_url: GAP_ANSWERS.linkedin_url,
      phone: "+1 555 0100",
    });

    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

    await page.getByRole("button", { name: "Software & IT" }).click();
    await page.getByRole("checkbox").first().check();
    await page.getByPlaceholder("Type a country, region or city").fill("Fix");
    await page.getByTestId("place-add").click();

    // Work mode is a preference, never a filter, so saving does not wait for one.
    await expect(page.getByTestId("live-count")).toHaveText(
      "12 open jobs match these preferences.",
    );
    await expect(page.getByTestId("preferences-submit")).toBeEnabled();

    await page.getByRole("button", { name: "Remote" }).click();
    await page.getByPlaceholder("Another employer to skip").fill("Acme Corp");
    await page.getByTestId("employer-add").click();

    // The live count is the search query, so typing the current employer must not ask the job source again.
    seed.matchCountCalls = 0;
    await page
      .locator("#current-employer")
      .pressSequentially("Acme Holdings", { delay: 20 });
    await page.waitForTimeout(700);
    expect(seed.matchCountCalls).toBe(0);

    await page.getByTestId("preferences-submit").click();

    // Step 5: the plan. Billing is off in this fixture, so the trial is the only choice.
    await expect(page).toHaveURL(/\/onboarding\/plan$/u);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(
      page.getByText("Billing is not set up on this server yet."),
    ).toBeVisible();
    await page.getByTestId("plan-continue").click();

    // Step 6: the first matches, then Start. The recovery prompt follows.
    await expect(page).toHaveURL(/\/onboarding\/matches$/u);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page.getByText("Backend engineer")).toBeVisible();

    await page.getByTestId("start-search").click();

    await expect(page).toHaveURL(/\/onboarding\/recovery$/u);

    await page.getByLabel("Passphrase").fill(PASSPHRASE);
    await page.getByLabel("Type it again").fill(PASSPHRASE);
    await page.getByTestId("recovery-export").click();

    await expect(
      page.getByText("Saved to /fixture/overture-recovery.overture-recovery"),
    ).toBeVisible();

    await page.getByTestId("finish-onboarding").click();

    await expect(page).toHaveURL(/\/review$/u);

    // Settings: the saved place is on Job Preferences; the daily limit is on Account Settings → Mail & applications,
    // and keep-awake is on Account Settings → Preferences & feeds. Each change saves as it is made.
    await page.goto("/profile/preferences");

    await expect(
      page.getByRole("heading", { name: "Job Preferences", level: 1 }),
    ).toBeVisible();

    // A saved place id is shown by the name a person picked, never the raw FreeHire id.
    await expect(
      page.getByRole("button", { name: "Remove Berlin" }),
    ).toBeVisible();

    await page.goto("/profile/account/mail");

    await expect(
      page.getByRole("heading", { name: "Account Settings", level: 1 }),
    ).toBeVisible();

    await page.getByLabel("Applications a day").fill("50");
    await page.getByLabel("Applications a day").press("Tab");

    await expect
      .poll(() => seed.settingsPutBodies.at(-1)?.dailyLimit)
      .toBeLessThanOrEqual(10);

    await page.goto("/profile/account/preferences");

    const keepAwake = page.getByRole("switch", {
      name: "Keep this computer awake while it is plugged in",
    });

    await keepAwake.click();

    await expect
      .poll(() => seed.settingsPutBodies.at(-1)?.keepAwake)
      .toBe(true);
  });

  for (const theme of ["light", "dark"] as const) {
    for (const width of [320, 390, 768, 1024, 1280]) {
      test(`captures the onboarding screens at ${String(width)}px, ${theme}`, async ({
        page,
      }) => {
        const seed = freshSeed();

        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
        await useTheme(page, theme);
        await mockEngine(page, seed);
        await page.goto("/onboarding/sign-in");

        await expect(
          page.getByRole("heading", { name: "Sign in with Google" }),
        ).toBeVisible();

        await expectNoHorizontalOverflow(page);

        await page.screenshot({
          path: join(SCREENSHOT_DIR, `sign-in-${String(width)}-${theme}.png`),
          fullPage: true,
        });

        seed.signedIn = true;
        seed.resumeUploaded = true;
        seed.facts = { ...RESUME_FACTS };
        await page.goto("/onboarding/gaps");

        await expect(page.getByLabel(factLabels.linkedin_url)).toBeVisible();

        await expectNoHorizontalOverflow(page);

        await page.screenshot({
          path: join(SCREENSHOT_DIR, `gaps-${String(width)}-${theme}.png`),
          fullPage: true,
        });

        await page.goto("/onboarding/preferences");

        await expect(page.getByTestId("preferences-submit")).toBeVisible();

        await expectNoHorizontalOverflow(page);

        await page.screenshot({
          path: join(
            SCREENSHOT_DIR,
            `preferences-${String(width)}-${theme}.png`,
          ),
          fullPage: true,
        });

        seed.facts = { ...RESUME_FACTS };

        await page.goto("/settings");

        await expect(
          page.getByRole("heading", { name: "Your saved answers", level: 2 }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);

        await page.screenshot({
          path: join(
            SCREENSHOT_DIR,
            `settings-details-${String(width)}-${theme}.png`,
          ),
          fullPage: true,
        });
      });
    }
  }
});
