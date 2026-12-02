import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import {
  generatePairingSecret,
  encodePairingQr,
} from "@overture/shared/pairing";
import { generatePhoneKeyPair } from "@overture/shared/phone-crypto";
import { z } from "zod";

const ConfirmBodySchema = z.object({ code: z.string().optional() });

/**
 * A desktop pairs a phone from the Settings card, in a real browser, against a stubbed engine (`docs/SPEC.md` §13).
 * The engine's pairing routes are answered by `page.route` fixtures that follow the same state the engine keeps. No
 * server, phone or account is involved, and every name here is fake.
 */

const ENGINE = "http://127.0.0.1:4777";
const CODE = "482915";

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

interface PairingSeed {
  state: "none" | "waiting" | "confirm" | "expired";
  paired: boolean;
  qr: string;
}

/**
 * Builds the seed: a real QR payload, so the card draws a code a phone could read.
 * @returns The seed for one test.
 */
async function freshSeed(): Promise<PairingSeed> {
  const desktop = await generatePhoneKeyPair();

  return {
    state: "none",
    paired: false,
    qr: encodePairingQr({
      relayId: "relay_fixture_pairing",
      desktopPublicKey: desktop.publicKey,
      pairingSecret: generatePairingSecret(),
    }),
  };
}

/** The flat objects the pairing routes answer with. */
type PairingAnswer = Record<string, string | boolean>;

/**
 * A JSON answer with the CORS headers the loopback origin needs.
 * @param route The intercepted request.
 * @param status The HTTP status.
 * @param body The JSON body.
 * @returns Nothing.
 */
async function answer(
  route: Route,
  status: number,
  body: PairingAnswer,
): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
    },
    body: JSON.stringify(body),
  });
}

/**
 * The pairing routes, following the engine's state: start shows a QR, the phone's finish moves to confirm, and a
 * right code keeps the pairing. Other engine routes answer 503 so only the pairing card is exercised.
 * @param route The intercepted request.
 * @param seed The state to read and update.
 * @returns Nothing.
 */
async function handleEngine(route: Route, seed: PairingSeed): Promise<void> {
  const request = route.request();
  const { pathname } = new URL(request.url());
  const method = request.method();

  if (method === "OPTIONS") {
    await answer(route, 204, {});

    return;
  }

  if (pathname === "/api/v1/me" && method === "GET") {
    await answer(route, 401, { error: "signed_out" });

    return;
  }

  if (pathname === "/api/v1/pairing" && method === "GET") {
    if (seed.state === "confirm") {
      await answer(route, 200, { state: "confirm", code: CODE });

      return;
    }

    if (seed.state === "waiting") {
      await answer(route, 200, { state: "waiting" });

      return;
    }

    if (seed.state === "expired") {
      seed.state = "none";
      await answer(route, 200, { state: "expired" });

      return;
    }

    await answer(route, 200, { state: "none", paired: seed.paired });

    return;
  }

  if (pathname === "/api/v1/pairing/start" && method === "POST") {
    seed.state = "waiting";

    await answer(route, 200, { qr: seed.qr });

    return;
  }

  if (pathname === "/api/v1/pairing/confirm" && method === "POST") {
    const parsed = ConfirmBodySchema.safeParse(
      JSON.parse(request.postData() ?? "{}"),
    );

    if (
      seed.state === "confirm" &&
      parsed.success &&
      parsed.data.code === CODE
    ) {
      seed.state = "none";
      seed.paired = true;

      await answer(route, 200, { ok: true });

      return;
    }

    await answer(route, 409, { error: "code_mismatch" });

    return;
  }

  if (pathname === "/api/v1/pairing/forget" && method === "POST") {
    seed.state = "none";
    seed.paired = false;

    await answer(route, 200, { ok: true });

    return;
  }

  await answer(route, 503, { error: "not_in_this_test" });
}

/**
 * @param page The page to theme.
 * @param theme The theme to store before the app loads.
 * @returns Nothing.
 */
async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

/**
 * Writes one line to the test log.
 * @param line The text to write.
 * @returns Nothing.
 */
function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * Prints what the page does while the card is under test, so a failure on a runner that cannot be reproduced locally
 * shows the page's own errors in the CI log.
 * @param page The page to watch.
 * @returns Nothing.
 */
function reportPage(page: Page): void {
  page.on("pageerror", (error) => {
    log(`[pairing] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      log(
        `[pairing] console.${message.type()}: ${message.text().slice(0, 300)}`,
      );
    }
  });
}

/**
 * Logs the headings the Settings page renders, once it has loaded.
 * @param page The page.
 * @returns Nothing.
 */
async function logHeadings(page: Page): Promise<void> {
  const headings = await page.locator("h1, h2").allTextContents();

  log(`[pairing] headings: ${JSON.stringify(headings)}`);
}

/**
 * Opens Settings at one width and theme, starts a pairing, and saves the card as a screenshot.
 * @param page The page.
 * @param seed The engine state; reset to none first.
 * @param theme The theme to store before the reload.
 * @param width The viewport width.
 * @returns Nothing.
 */
async function captureCard(
  page: Page,
  seed: PairingSeed,
  theme: "light" | "dark",
  width: number,
): Promise<void> {
  seed.state = "none";
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/profile/account/preferences");
  await page.evaluate((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
  await page.reload();
  await page.getByRole("button", { name: "Pair a phone" }).click();
  await expect(
    page.getByRole("img", { name: "Pairing code for your phone" }),
  ).toBeVisible();
  await page
    .getByRole("heading", { name: "Phone" })
    .locator("..")
    .screenshot({
      path: join(SCREENSHOT_DIR, `phone-pairing-${theme}-${width}.png`),
    });
}

test.describe("phone pairing in Settings", () => {
  test("a desktop pairs a phone: the QR shows, a wrong code keeps nothing, the right code keeps the pairing", async ({
    page,
  }) => {
    const seed = await freshSeed();

    reportPage(page);
    await useTheme(page, "light");
    await page.route(`${ENGINE}/**`, async (route) => {
      await handleEngine(route, seed);
    });

    await page.goto("/profile/account/preferences");

    const card = page.getByRole("heading", { name: "Phone" });

    try {
      await expect(card).toBeVisible();
    } catch (error: unknown) {
      await logHeadings(page);
      throw error;
    }

    await page.getByRole("button", { name: "Pair a phone" }).click();
    await expect(
      page.getByRole("img", { name: "Pairing code for your phone" }),
    ).toBeVisible();

    seed.state = "confirm";

    await expect(
      page.getByRole("heading", { name: "Check the six digits" }),
    ).toBeVisible({ timeout: 10_000 });

    await page.getByLabel("Six digits from your phone").fill("111111");
    await page.getByRole("button", { name: "Keep this pairing" }).click();
    await expect(
      page.getByText(
        "Those digits do not match. Check the phone and try again.",
      ),
    ).toBeVisible();
    expect(seed.paired).toBe(false);

    await page.getByLabel("Six digits from your phone").fill(CODE);
    await page.getByRole("button", { name: "Keep this pairing" }).click();

    await expect(page.getByText("Your phone is paired.")).toBeVisible();
    expect(seed.paired).toBe(true);
  });

  test("an expired pairing says so and lets the person start again", async ({
    page,
  }) => {
    const seed = await freshSeed();

    seed.state = "expired";
    await useTheme(page, "light");
    await page.route(`${ENGINE}/**`, async (route) => {
      await handleEngine(route, seed);
    });

    await page.goto("/profile/account/preferences");

    try {
      await expect(
        page.getByRole("alert").filter({ hasText: "The code expired" }),
      ).toBeVisible();
    } catch (error: unknown) {
      await logHeadings(page);
      throw error;
    }

    await page.getByRole("button", { name: "Pair a phone" }).click();
    await expect(
      page.getByRole("img", { name: "Pairing code for your phone" }),
    ).toBeVisible();
  });

  test("the pairing card reads well at phone and desktop widths, in light and dark", async ({
    page,
  }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const seed = await freshSeed();

    await page.route(`${ENGINE}/**`, async (route) => {
      await handleEngine(route, seed);
    });

    await captureCard(page, seed, "light", 390);
    await captureCard(page, seed, "light", 1280);
    await captureCard(page, seed, "dark", 390);
    await captureCard(page, seed, "dark", 1280);
  });
});
