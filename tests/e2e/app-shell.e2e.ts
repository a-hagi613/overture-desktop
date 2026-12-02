import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import type { ApplicationState, ApplicationSummary } from "@overture/shared";

/**
 * The app shell in a real browser (`docs/SPEC.md` §9; Overture's sidebar, `DESIGN.md` §5). The engine is answered by
 * `page.route` fixtures; every name and value is fake. `SHELL_SCREENSHOTS=1` also writes the issue #182 evidence
 * images beside the Overture references.
 */

const ENGINE = "http://127.0.0.1:4777";
const iso = "2026-12-01T10:00:00.000Z";

const EVIDENCE_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "design",
  "review",
  "issue-182",
);

function summary(
  id: string,
  state: ApplicationState,
  company: string,
): ApplicationSummary {
  return {
    id,
    jobId: `job-${id}`,
    company,
    title: "Platform engineer",
    place: "Remote",
    ats: "greenhouse",
    state,
    score: 82,
    needsYouReason: state === "needs_you" ? "captcha" : null,
    stateChangedAt: iso,
    submittedAt: null,
  };
}

const APPLICATIONS: ApplicationSummary[] = [
  summary("app-1", "ready", "Northwind Labs"),
  summary("app-2", "ready", "Contoso Tools"),
  summary("app-3", "needs_you", "Fabrikam Works"),
];

const ME = {
  user: {
    id: "user-1",
    email: "reviewer@example.test",
    name: "Sample Reviewer",
  },
  plan: "trial",
  limits: {
    applications: 3,
    periodDays: null,
    dailyCap: 10,
    dailyLimitEditable: false,
  },
  usedToday: 1,
  usedPeriod: 1,
  aiBudgetLeftMicros: 0,
};

type FixtureBody = ApplicationSummary[] | typeof ME | { error: string };

async function json(
  route: Route,
  status: number,
  payload: FixtureBody,
): Promise<void> {
  await route.fulfill({
    status,
    headers: {
      "access-control-allow-origin": "*",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

async function mockEngine(page: Page): Promise<void> {
  await page.route(`${ENGINE}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());

    if (route.request().method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "authorization, content-type",
          "access-control-allow-methods": "GET, POST, PUT, PATCH, OPTIONS",
        },
      });

      return;
    }

    if (pathname === "/api/v1/me") {
      await json(route, 200, ME);

      return;
    }

    if (pathname === "/api/v1/applications") {
      await json(route, 200, APPLICATIONS);

      return;
    }

    await json(route, 404, { error: "not_in_shell_fixture" });
  });
  await page.routeWebSocket(/127\.0\.0\.1:4777/u, async (socket) => {
    await socket.close();
  });
}

async function setThemeBeforeLoad(
  page: Page,
  theme: "light" | "dark",
): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

/**
 * Writes the expanded, rail, narrow and sheet images for one theme.
 * @param page A fresh page.
 * @param theme The theme to capture.
 */
async function captureTheme(
  page: Page,
  theme: "light" | "dark",
): Promise<void> {
  await setThemeBeforeLoad(page, theme);
  await mockEngine(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/board");
  await expect(page.locator("[data-shell-sidebar]")).toBeVisible();
  await expect(page.getByText("Balance", { exact: true })).toBeVisible();
  await expect(
    page
      .locator("[data-shell-sidebar]")
      .getByRole("button", { name: "Account menu" }),
  ).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-expanded-1280-${theme}.png`),
  });

  await page
    .locator("[data-shell-sidebar]")
    .getByRole("button", { name: "Account menu" })
    .click();
  await expect(
    page.getByRole("menuitem", { name: /^(?:Dark|Light) mode/u }),
  ).toBeVisible();
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-menu-1280-${theme}.png`),
  });
  await page.keyboard.press("Escape");

  await page
    .locator("[data-shell-sidebar]")
    .getByRole("button", { name: "Collapse sidebar" })
    .click();
  await expect(page.locator("[data-shell-rail]")).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-rail-1280-${theme}.png`),
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/board");
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-narrow-390-${theme}.png`),
  });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(
    page.getByRole("dialog", { name: "App navigation" }),
  ).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-sheet-390-${theme}.png`),
  });
}

test.describe("app shell (#182)", () => {
  test("the sidebar lists Overture's order and collapses to a rail that survives a reload", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/board");

    const sidebar = page.locator("[data-shell-sidebar]");
    const rail = page.locator("[data-shell-rail]");
    const nav = sidebar.getByRole("navigation", { name: "Main" });

    await expect(nav.getByRole("link", { name: /^Tracker$/u })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Ready/u })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Review/u })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Health" })).toHaveCount(0);
    await sidebar.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Health" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(nav.getByRole("link", { name: "Matches" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Home" })).toBeVisible();
    await expect(sidebar.getByText("Inbox")).toHaveCount(0);
    await expect(sidebar.getByText("Calendar")).toHaveCount(0);

    await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toBeHidden();
    await expect(rail).toBeVisible();

    await page.reload();
    await expect(page.locator("[data-shell-sidebar]")).toBeHidden();
    await expect(page.locator("[data-shell-rail]")).toBeVisible();

    await page
      .locator("[data-shell-rail]")
      .getByRole("button", { name: "Expand sidebar" })
      .click();
    await expect(page.locator("[data-shell-sidebar]")).toBeVisible();

    await page.reload();
    await expect(page.locator("[data-shell-sidebar]")).toBeVisible();
    await expect(page.locator("[data-shell-rail]")).toBeHidden();
  });

  test("on a narrow window the navigation opens as a sheet and closes after a link is followed", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/board");

    await page.getByRole("button", { name: "Open navigation" }).click();
    const sheet = page.getByRole("dialog", { name: "App navigation" });
    await expect(sheet).toBeVisible();

    await sheet.getByRole("link", { name: /^Review/u }).click();
    await expect(page).toHaveURL(/\/needs-you$/u);
    await expect(sheet).toBeHidden();
  });

  test("Dark mode sits in the account menu, the only theme control, and switches the theme", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/board");

    const sidebar = page.locator("[data-shell-sidebar]");
    await expect(sidebar.getByRole("switch")).toHaveCount(0);

    await sidebar.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/u);
  });

  test("Ctrl+K opens search, a company finds its card, and Enter opens it", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/board");
    await expect(page.locator("[data-shell-sidebar]")).toBeVisible();

    await page.keyboard.press("Control+K");
    const dialog = page.getByRole("dialog", { name: "Search" });
    await expect(dialog).toBeVisible();

    await page.keyboard.type("fabrikam");
    await expect(
      dialog.getByRole("option", { name: /Fabrikam Works/u }),
    ).toBeVisible();

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/applications\/app-3$/u);
    await expect(dialog).toBeHidden();
  });

  test("the search button opens the same dialog", async ({ page }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/board");

    await page
      .locator("[data-shell-sidebar]")
      .getByRole("button", { name: /Search/u })
      .click();
    await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
    await page.getByRole("option", { name: "Review" }).click();
    await expect(page).toHaveURL(/\/needs-you$/u);
  });

  test("captures the shell evidence for issue #182", async ({ browser }) => {
    test.skip(
      process.env.SHELL_SCREENSHOTS !== "1",
      "set SHELL_SCREENSHOTS=1 to write the evidence images",
    );
    mkdirSync(EVIDENCE_DIR, { recursive: true });

    await captureTheme(await browser.newPage(), "light");
    await captureTheme(await browser.newPage(), "dark");
  });
});
