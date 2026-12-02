import type { Page, Route } from "@playwright/test";

import type { MeResponse, OnboardingProgress } from "@overture/shared";

/**
 * The two reads the copied app shell uses to decide whether a person may see the workspace (issue #182): who is
 * signed in (`GET /api/v1/me`) and whether setup is done (`GET /api/v1/onboarding`). Specs that are not testing
 * sign-in or onboarding answer just these two routes, so the engine, the database and every other screen stay real.
 * Every value here is fake.
 */

/** A signed-in trial account, in the shape the shell's `authClient.useSession` reads. */
export const SIGNED_IN_ME: MeResponse = {
  user: {
    email: "reviewer@example.test",
    id: "user-fixture",
    name: "Sample Reviewer",
  },
  limits: {
    applications: 3,
    dailyCap: 10,
    dailyLimitEditable: false,
    periodDays: null,
  },
  plan: "trial",
  aiBudgetLeftMicros: 0,
  usedPeriod: 1,
  usedToday: 1,
};

/** Setup as finished, so the shell opens the workspace instead of the setup flow. */
export const ONBOARDED_PROGRESS: OnboardingProgress = {
  signedIn: true,
  resumeUploaded: true,
  gapsDone: true,
  preferencesSaved: true,
  planChosen: true,
  started: true,
};

/**
 * @param route The intercepted request.
 * @param body A shell contract value.
 * @returns Nothing; the route is fulfilled with JSON.
 */
export async function fulfillShellJson(
  route: Route,
  body: MeResponse | OnboardingProgress,
): Promise<void> {
  await route.fulfill({
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

/**
 * Answers the shell's two gate reads for the whole page lifetime.
 * @param page The page under test.
 * @returns Nothing; the routes stay installed until the page closes.
 */
export async function mockShellGate(page: Page): Promise<void> {
  await page.route("**/api/v1/me", async (route) => {
    await fulfillShellJson(route, SIGNED_IN_ME);
  });
  await page.route("**/api/v1/onboarding", async (route) => {
    await fulfillShellJson(route, ONBOARDED_PROGRESS);
  });
}
