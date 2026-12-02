import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { mockShell } from "./shell-fixtures.ts";

/**
 * In-app updates in a real browser (`docs/SPEC.md` §4.1). The dev build uses a fake updater that the spec installs on
 * the page before the app loads, so nothing reaches the network and nothing is installed. The fake records every call
 * it receives; these specs assert on that log, never on a real download or restart. Every version here is made up.
 *
 * The only update surface the copied Overture UI ships is the desktop update banner: a check quietly downloads and
 * the banner offers Restart now / Later. There is no Settings "About" section in Overture's screens, so a failed check
 * shows nothing at all — no dialog and no banner — and the next scheduled check tries again.
 */

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

/** How long the controller waits before its first automatic check (`UPDATE_FIRST_CHECK_MS`). */
const FIRST_CHECK_TIMEOUT = 20_000;

declare global {
  // The dev fake writes its call log here (`web/src/lib/app-updates-runtime.ts`); the specs read it back.
  var overtureFakeUpdaterCalls: string[] | undefined;
}

/** The fake's answers for one test. */
interface FakeFeed {
  readonly currentVersion: string;
  readonly available: string | null;
  readonly checkFails?: boolean;
  readonly downloadFails?: boolean;
  readonly submitting?: boolean;
}

const FEED_WITH_UPDATE: FakeFeed = {
  currentVersion: "0.1.0",
  available: "0.2.0",
};

/**
 * Installs the fake before the app loads, and sets the theme the screenshots use.
 * @param page The page under test.
 * @param feed What the fake feed answers.
 * @param theme The theme to apply.
 */
async function installFake(
  page: Page,
  feed: FakeFeed,
  theme: "light" | "dark" = "light",
): Promise<void> {
  await page.addInitScript(
    (value: { feed: FakeFeed; theme: string }) => {
      globalThis.localStorage.setItem("overture.theme", value.theme);
      Object.assign(globalThis, { overtureFakeUpdater: value.feed });
    },
    { feed, theme },
  );
}

/**
 * The calls the fake has seen, in order.
 * @param page The page under test.
 * @returns The recorded call names.
 */
async function fakeCalls(page: Page): Promise<string[]> {
  return page.evaluate(() => globalThis.overtureFakeUpdaterCalls ?? []);
}

/**
 * Opens the app and waits for the automatic first check to download the offered update.
 * @param page The page under test.
 * @returns The banner.
 */
async function openWithReadyUpdate(page: Page) {
  await page.goto("/tracker");

  const banner = page.getByTestId("update-banner");

  await expect(banner).toBeVisible({ timeout: FIRST_CHECK_TIMEOUT });
  await expect(
    banner.getByRole("heading", {
      name: "Overture 0.2.0 is ready. Restart to use it.",
    }),
  ).toBeVisible();

  return banner;
}

/**
 * Saves a screenshot of the banner, for the PR.
 * @param page The page under test.
 * @param name The file name without extension.
 * @param width The viewport width.
 */
async function snap(page: Page, name: string, width: number): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.evaluate(() => {
    globalThis.scrollTo(0, 0);
  });
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}-${String(width)}.png`),
    fullPage: false,
  });
}

test.describe("in-app updates", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockShell(page);
  });

  test("a found update is downloaded in the background, and nothing is installed", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE);

    const banner = await openWithReadyUpdate(page);

    await expect(
      banner.getByRole("button", { name: "Restart now" }),
    ).toBeVisible();
    await expect(banner.getByRole("button", { name: "Later" })).toBeVisible();

    await expect
      .poll(async () => fakeCalls(page))
      .toEqual(["check", "download"]);

    await snap(page, "update-banner-light", 1280);
  });

  test("Later hides the banner for this session and keeps the update ready", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE);

    const banner = await openWithReadyUpdate(page);

    await banner.getByRole("button", { name: "Later" }).click();

    await expect(banner).toBeHidden();
    // The update is still downloaded and waiting: Later only hides the notice, it never cancels or installs it.
    expect(await fakeCalls(page)).toEqual(["check", "download"]);
  });

  test("Restart now installs and relaunches when no application is submitting", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE);

    const banner = await openWithReadyUpdate(page);

    await banner.getByRole("button", { name: "Restart now" }).click();

    await expect
      .poll(async () => fakeCalls(page))
      .toEqual([
        "check",
        "download",
        "submissionRunning",
        "install",
        "relaunch",
      ]);
  });

  test("Restart waits while an application is submitting, and says so", async ({
    page,
  }) => {
    await installFake(page, { ...FEED_WITH_UPDATE, submitting: true });

    const banner = await openWithReadyUpdate(page);

    await banner.getByRole("button", { name: "Restart now" }).click();

    await expect(banner).toContainText(
      "An application is being submitted, so Overture cannot restart yet.",
    );

    const calls = await fakeCalls(page);

    expect(calls).toContain("submissionRunning");
    expect(calls).not.toContain("install");
    expect(calls).not.toContain("relaunch");
  });

  test("a failed check is quiet: no dialog and no banner", async ({ page }) => {
    await installFake(page, { ...FEED_WITH_UPDATE, checkFails: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tracker");

    await expect
      .poll(async () => fakeCalls(page), { timeout: FIRST_CHECK_TIMEOUT })
      .toContain("check");

    await expect(page.getByTestId("update-banner")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a download that fails installs nothing", async ({ page }) => {
    await installFake(page, { ...FEED_WITH_UPDATE, downloadFails: true });

    await page.goto("/tracker");

    await expect
      .poll(async () => fakeCalls(page), { timeout: FIRST_CHECK_TIMEOUT })
      .toEqual(["check", "download"]);

    await expect(page.getByTestId("update-banner")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the dark theme banner renders for the screenshots", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE, "dark");
    await page.setViewportSize({ width: 390, height: 844 });

    const banner = await openWithReadyUpdate(page);

    await expect(banner).toBeVisible();
    await snap(page, "update-banner-dark", 390);
  });
});
