import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import type { ApplicationState, ApplicationSummary } from "@overture/shared";

import { mockShell } from "./shell-fixtures.ts";

/**
 * The app shell in a real browser (`docs/SPEC.md` §9; Overture's sidebar, `DESIGN.md` §5). The engine is answered by
 * `page.route` fixtures; every name and value is fake. `SHELL_SCREENSHOTS=1` also writes the issue #182 evidence
 * images beside the Overture references.
 *
 * The shell is Overture's copied frame: one collapsible sidebar (which becomes the icon rail), a sheet on the tablet
 * width, the phone tab bar below `md`, and the workspace search dialog behind Ctrl+K. Health and Live view are
 * desktop-only routes (`/health`, `/live`) and are opened by their address; the account menu links to Health, Mailbox,
 * Pair phone and Recovery.
 */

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

/**
 * Answers the shell's engine reads so a signed-in, onboarded workspace renders with these cards.
 * @param page The page under test.
 * @returns Nothing; the routes stay installed for the page.
 */
async function mockEngine(page: Page): Promise<void> {
  await mockShell(page, { applications: APPLICATIONS });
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
 * The expanded sidebar: Overture's fixed column with the labelled navigation.
 * @param page The page under test.
 * @returns The expanded sidebar element.
 */
function expandedSidebar(page: Page) {
  return page
    .locator("[data-shell-sidebar]")
    .filter({ has: page.getByRole("button", { name: "Collapse sidebar" }) });
}

/**
 * The collapsed rail: the same element, with only icons and the expand control.
 * @param page The page under test.
 * @returns The collapsed rail element.
 */
function rail(page: Page) {
  return page
    .locator("[data-shell-sidebar]")
    .filter({ has: page.getByRole("button", { name: "Expand sidebar" }) });
}

/**
 * Writes the expanded, rail, narrow and drawer images for one theme.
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
  await page.goto("/tracker");
  await expect(expandedSidebar(page)).toBeVisible();
  await expect(page.getByText("Balance", { exact: true })).toBeVisible();
  await expect(
    expandedSidebar(page).getByRole("button", { name: "Account menu" }),
  ).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-expanded-1280-${theme}.png`),
  });

  await expandedSidebar(page)
    .getByRole("button", { name: "Account menu" })
    .click();
  await expect(
    page.getByRole("menuitem", { name: /^(?:Dark|Light) mode/u }),
  ).toBeVisible();
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-menu-1280-${theme}.png`),
  });
  await page.keyboard.press("Escape");

  await expandedSidebar(page)
    .getByRole("button", { name: "Collapse sidebar" })
    .click();
  await expect(rail(page)).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-rail-1280-${theme}.png`),
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tracker");
  await expect(page.locator("[data-mobile-header]")).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: join(EVIDENCE_DIR, `shell-narrow-390-${theme}.png`),
  });

  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/tracker");
  await rail(page).getByRole("button", { name: "Expand sidebar" }).click();
  await expect(
    page.getByRole("dialog", { name: "Workspace navigation" }),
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
    await page.goto("/tracker");

    const sidebar = expandedSidebar(page);
    const nav = sidebar.getByRole("navigation", { name: "Main" });

    await expect(nav.getByRole("link", { name: /^Tracker$/u })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Ready/u })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Review/u })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Matches$/u })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Health" })).toHaveCount(0);

    await sidebar.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Billing" })).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Account settings" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Dark mode" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Sign out" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    // The desktop build switches the Inbox and Calendar surfaces off (`desktop-features.ts`), so neither entry is
    // offered, and the drawer's own heading is the only place they could have appeared.
    await expect(sidebar.getByText("Inbox")).toHaveCount(0);
    await expect(sidebar.getByText("Calendar")).toHaveCount(0);

    await expect(
      nav.getByRole("button", { name: "Applications" }),
    ).toBeVisible();
    await expect(sidebar.getByText("Balance", { exact: true })).toBeVisible();

    await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(expandedSidebar(page)).toHaveCount(0);
    await expect(rail(page)).toBeVisible();

    await page.reload();
    await expect(expandedSidebar(page)).toHaveCount(0);
    await expect(rail(page)).toBeVisible();

    await rail(page).getByRole("button", { name: "Expand sidebar" }).click();
    await expect(expandedSidebar(page)).toBeVisible();

    await page.reload();
    await expect(expandedSidebar(page)).toBeVisible();
    await expect(rail(page)).toHaveCount(0);
  });

  test("the tablet rail opens the navigation drawer, and following a link closes it", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/tracker");

    await rail(page).getByRole("button", { name: "Expand sidebar" }).click();
    const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("link", { name: /^Review/u }).click();
    await expect(page).toHaveURL(/\/review$/u);
    await expect(drawer).toBeHidden();
  });

  test("the phone tab bar carries the primary destinations", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tracker");

    await expect(page.locator("[data-mobile-header]")).toBeVisible();
    await expect(rail(page)).toHaveCount(0);

    const tabs = page.getByRole("navigation", { name: "Primary" });

    await expect(tabs.getByRole("link", { name: /^Home$/u })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Tracker$/u })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Ready/u })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Review/u })).toBeVisible();

    await tabs.getByRole("link", { name: /^Review/u }).click();
    await expect(page).toHaveURL(/\/review$/u);
  });

  test("Dark mode sits in the account menu, the only theme control, and switches the theme", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tracker");

    const sidebar = expandedSidebar(page);

    await expect(sidebar.getByRole("switch")).toHaveCount(0);

    await sidebar.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/u);
  });

  test("The account menu links to each desktop-only screen", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tracker");

    const sidebar = expandedSidebar(page);

    await sidebar.getByRole("button", { name: "Account menu" }).click();
    await expect(
      page.getByRole("menuitem", { name: "Health" }),
    ).toHaveAttribute("href", "/health");
    await expect(
      page.getByRole("menuitem", { name: "Mailbox" }),
    ).toHaveAttribute("href", "/desktop/mail");
    await expect(
      page.getByRole("menuitem", { name: "Pair phone" }),
    ).toHaveAttribute("href", "/desktop/pair");
    await expect(
      page.getByRole("menuitem", { name: "Recovery" }),
    ).toHaveAttribute("href", "/desktop/recovery");
  });

  test("Ctrl+K opens search, a company finds its card, and Enter opens it", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tracker");
    await expect(expandedSidebar(page)).toBeVisible();

    await page.keyboard.press("Control+K");
    const dialog = page.getByRole("dialog", { name: "Search" });
    await expect(dialog).toBeVisible();

    await page.keyboard.type("fabrikam");
    await expect(
      dialog.getByRole("option", { name: /Fabrikam Works/u }),
    ).toBeVisible();

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/tracker\?application=app-3$/u);
    await expect(dialog).toBeHidden();
  });

  test("the search button opens the same dialog", async ({ page }) => {
    await mockEngine(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/tracker");

    await expandedSidebar(page)
      .getByRole("button", { name: /Search/u })
      .click();
    await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
    await page.getByRole("option", { name: "Review" }).click();
    await expect(page).toHaveURL(/\/review$/u);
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
