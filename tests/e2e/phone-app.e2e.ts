import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, WebSocketRoute } from "@playwright/test";
import { z } from "zod";

import { answerFrame } from "../../engine/src/relay/relay-client.ts";
import {
  encodePairingQr,
  generatePairingSecret,
} from "@overture/shared/pairing";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
} from "@overture/shared/phone-crypto";
import type {
  ApplicationDetail,
  ApplicationSummary,
} from "@overture/shared/api";

/**
 * The phone PWA's screens in a real browser (`docs/SPEC.md` §13). The desktop is a fake paired on the relay: the
 * WebSocket is answered by the engine's own frame handler, so the encryption round trip is real, and the pairing
 * request is answered by the test. No real account, no real data, nothing leaves the loopback address.
 */

const PHONE = "http://127.0.0.1:5174/app/";
const RELAY_ID = "relay_e2e_phone_0001";
const PairBodySchema = z.object({ phonePublicKey: z.string() });

/**
 * A promise of a value, for fakes that answer asynchronously.
 * @param value The value to answer with.
 * @returns A promise that resolves to it.
 */
async function settled<T>(value: T): Promise<T> {
  return new Promise<T>((resolve) => {
    resolve(value);
  });
}

const SCREENSHOT_DIR =
  process.env["OVERTURE_PHONE_SHOTS"] ??
  join(process.cwd(), "test-results", "phone-shots");

const READY: ApplicationSummary = {
  id: "app_ready_1",
  jobId: "job_ready_1",
  company: "Example Co",
  title: "Support Engineer",
  place: "Remote",
  ats: "greenhouse",
  state: "ready",
  score: 0.82,
  needsYouReason: null,
  stateChangedAt: "2026-12-02T08:00:00.000Z",
  submittedAt: null,
};

const NEEDS_YOU: ApplicationSummary = {
  ...READY,
  id: "app_needs_1",
  jobId: "job_needs_1",
  title: "Operations Analyst",
  state: "needs_you",
  needsYouReason: "missing_answer",
};

const CONFIRMED: ApplicationSummary = {
  ...READY,
  id: "app_confirmed_1",
  jobId: "job_confirmed_1",
  title: "Data Engineer",
  state: "confirmed",
  submittedAt: "2026-12-02T09:00:00.000Z",
};

const MAYBE_SUBMITTED: ApplicationSummary = {
  ...READY,
  id: "app_maybe_1",
  jobId: "job_maybe_1",
  title: "Release Manager",
  state: "maybe_submitted",
  needsYouReason: "adapter_error",
};

const ALL = [READY, NEEDS_YOU, CONFIRMED, MAYBE_SUBMITTED];

const DETAIL: ApplicationDetail = {
  ...READY,
  applyUrl: "https://boards.example.test/job/ready-1",
  approvedHash: "hash_e2e_must_not_reach_the_phone",
  answers: [
    {
      fieldId: "field_email",
      flagged: false,
      label: "Email",
      required: true,
      source: "fact",
      value: "fake.person@example.test",
    },
    {
      fieldId: "field_why",
      flagged: false,
      label: "Why us",
      required: false,
      source: "writing",
      value: "Because the fake company builds fake support tools.",
    },
  ],
  documents: [
    {
      body: "Dear Example Co, I am a fake support engineer.",
      kind: "cover_letter",
    },
  ],
  flags: [],
  timeline: [
    {
      id: "ev_1",
      at: "2026-12-02T07:00:00.000Z",
      kind: "discovered",
      summary: "Found the posting",
    },
    {
      id: "ev_2",
      at: "2026-12-02T08:00:00.000Z",
      kind: "ready",
      summary: "Ready for your review",
    },
  ],
};

const TODAY = {
  ready: 1,
  needsYou: 1,
  inProgress: 0,
  submittedToday: 2,
  confirmedToday: 1,
  usedToday: 2,
  dailyCap: 10,
};

const HEALTH = {
  ok: true,
  version: "0.1.0-e2e",
  uptimeSeconds: 120,
  database: "ok",
  browser: "ready",
  lastFreehirePollAt: "2026-12-02T08:30:00.000Z",
};

/**
 * The fixture answer for one allowed route.
 * @param path The route, with its query string.
 * @returns The status and body.
 */
function answerFor(path: string) {
  const [route = "", query = ""] = path.split("?");

  if (route === "/api/v1/today") {
    return { status: 200, body: JSON.stringify(TODAY) };
  }

  if (route === "/api/v1/health") {
    return { status: 200, body: JSON.stringify(HEALTH) };
  }

  if (route === "/api/v1/applications") {
    let list: ApplicationSummary[] = ALL;

    if (query.includes("state=needs_you")) {
      list = [NEEDS_YOU];
    } else if (query.includes("state=ready")) {
      list = [READY];
    } else if (query.includes("state=submitted")) {
      // The engine filters by the exact state; this fixture has no plain `submitted` card.
      list = [];
    }

    return { status: 200, body: JSON.stringify(list) };
  }

  if (route === `/api/v1/applications/${DETAIL.id}`) {
    return { status: 200, body: JSON.stringify(DETAIL) };
  }

  return { status: 404, body: JSON.stringify({ error: "not_found" }) };
}

/**
 * A fake paired desktop: it adopts the phone's key from the pairing request, then answers every relay frame with the
 * engine's own handler. A paused desktop answers nothing, which the phone reads as offline.
 * @param page The page whose relay WebSocket is faked.
 * @returns The desktop's pairing QR text, and a switch that makes the desktop go quiet.
 */
async function fakeDesktop(page: Page) {
  const control = { answering: true };

  const desktop = await generatePhoneKeyPair();
  const secret = generatePairingSecret();

  const qr = encodePairingQr({
    relayId: RELAY_ID,
    desktopPublicKey: desktop.publicKey,
    pairingSecret: secret,
  });

  let key: CryptoKey | null = null;
  let desktopCounter = 1;
  let phoneCounter = 0;

  await page.route("**/v1/pair/finish", async (route) => {
    const body: unknown = JSON.parse(route.request().postData() ?? "{}");
    const { phonePublicKey } = PairBodySchema.parse(body);

    key = await deriveRelayKey(
      desktop.privateKey,
      phonePublicKey,
      RELAY_ID,
      secret,
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ paired: true }),
    });
  });

  await page.routeWebSocket(/\/v1\/relay/u, (socket: WebSocketRoute) => {
    socket.onMessage(async (message) => {
      const text = z.string().safeParse(message);

      if (!control.answering || key === null || !text.success) {
        return;
      }

      const outcome = await answerFrame(text.data, {
        key,
        relayId: RELAY_ID,
        lastPhoneCounter: phoneCounter,
        nextDesktopCounter: desktopCounter,
        answer: async (_method, path) => settled(answerFor(path)),
      });

      if (outcome.kind === "reply") {
        const { phoneCounter: seen, text: reply } = outcome;

        phoneCounter = seen;
        desktopCounter += 1;
        socket.send(reply);
      }
    });
  });

  return { qr, control };
}

/**
 * Pairs the phone through the screen the way a person does: paste the code, read the match, confirm it.
 * @param page The phone page.
 * @param qr The pairing code text.
 */
async function pairThroughTheScreen(page: Page, qr: string): Promise<void> {
  await page.goto(`${PHONE}pair`);
  await page.getByLabel("Pairing code text").fill(qr);
  await page.getByRole("button", { name: "Pair", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Compare this code with your computer" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "The codes match" }).click();
  await expect(page.getByText("This phone is paired.")).toBeVisible();
}

/**
 * Saves a screenshot of the current screen for the pull request.
 * @param page The phone page.
 * @param name The file name, without the directory.
 */
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: true,
  });
}

test.describe("§13 phone screens against a fake paired desktop", () => {
  test.describe.configure({ timeout: 90_000 });

  test("an unpaired phone says how to pair and reads nothing", async ({
    page,
  }) => {
    await page.goto(PHONE);

    await expect(
      page.getByRole("heading", { name: "Pair this phone" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Pair this phone" }),
    ).toBeVisible();
  });

  test("pairing shows the 6-digit match and reads only after the user confirms", async ({
    page,
  }) => {
    const { qr } = await fakeDesktop(page);

    await page.goto(`${PHONE}pair`);
    await page.getByLabel("Pairing code text").fill(qr);
    await page.getByRole("button", { name: "Pair", exact: true }).click();

    const code = (await page.locator("output").first().textContent()) ?? "";

    expect(code).toMatch(/^\d{6}$/u);

    // Before confirming, Today still says the phone is not paired: nothing is read until the match is confirmed.
    await page.goto(PHONE);
    await expect(
      page.getByRole("heading", { name: "Pair this phone" }),
    ).toBeVisible();

    await page.goto(`${PHONE}pair`);
    await expect(page.locator("output").first()).toHaveText(code);
    await page.getByRole("button", { name: "The codes match" }).click();
    await expect(page.getByText("This phone is paired.")).toBeVisible();
  });

  test("a paired phone shows today's numbers from the desktop", async ({
    page,
  }) => {
    const { qr } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);
    await page.goto(PHONE);

    await expect(
      page.getByRole("heading", { name: "Your numbers" }),
    ).toBeVisible();
    await expect(page.getByText("Ready to review")).toBeVisible();
    await expect(page.locator("dd").first()).toHaveText(String(TODAY.ready));
  });

  test("the Ready and Needs you lists are read-only and open a timeline", async ({
    page,
  }) => {
    const { qr } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);
    await page.goto(`${PHONE}ready`);
    await expect(page.getByText("Support Engineer")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /approve|edit|reject/iu }),
    ).toHaveCount(0);

    await page.getByRole("link", { name: /Support Engineer/u }).click();
    await expect(
      page.getByRole("heading", { name: "Support Engineer" }),
    ).toBeVisible();
    await expect(page.getByText("Ready for your review")).toBeVisible();
    await expect(
      page.getByText("Read only. Review and approval happen on your computer."),
    ).toBeVisible();
    // The relay redacts the detail before it reaches the phone: the labels stay, the values never arrive.
    await expect(page.getByText("fake.person@example.test")).toHaveCount(0);
    await expect(
      page.getByText("Because the fake company builds fake support tools."),
    ).toHaveCount(0);
    await expect(
      page.getByText("Dear Example Co, I am a fake support engineer."),
    ).toHaveCount(0);
    await expect(
      page.getByText("hash_e2e_must_not_reach_the_phone"),
    ).toHaveCount(0);

    await page.goto(`${PHONE}needs-you`);
    await expect(page.getByText("Operations Analyst")).toBeVisible();
  });

  test("a confirmed card stays in Submitted and an unknown result shows in Needs you", async ({
    page,
  }) => {
    const { qr } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);

    await page.goto(`${PHONE}submitted`);
    await expect(page.getByText("Data Engineer")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /approve|edit|reject/iu }),
    ).toHaveCount(0);

    await page.goto(`${PHONE}needs-you`);
    await expect(page.getByText("Release Manager")).toBeVisible();

    // Ready shows only ready cards, not the confirmed or unknown ones.
    await page.goto(`${PHONE}ready`);
    await expect(page.getByText("Support Engineer")).toBeVisible();
    await expect(page.getByText("Data Engineer")).toHaveCount(0);
    await expect(page.getByText("Release Manager")).toHaveCount(0);
  });

  test("the Needs you count on Today opens the Needs you list", async ({
    page,
  }) => {
    const { qr } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);
    await page.goto(PHONE);
    await expect(
      page.getByRole("heading", { name: "Your numbers" }),
    ).toBeVisible();

    await page
      .getByRole("main")
      .getByRole("link", { name: /Needs you/u })
      .click();

    await expect(page).toHaveURL(/\/app\/needs-you$/u);
    await expect(page.getByText("Operations Analyst")).toBeVisible();
  });

  test("the Today counts are a valid definition list, with the link inside its value", async ({
    page,
  }) => {
    const { qr } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);
    await page.goto(PHONE);
    await expect(
      page.getByRole("heading", { name: "Your numbers" }),
    ).toBeVisible();

    const needsYou = page
      .getByRole("main")
      .getByRole("link", { name: /Needs you/u });

    // A <dt>/<dd> pair may live in a div inside the <dl>, but never inside a link: that breaks the list's semantics.
    expect(
      await needsYou.evaluate((element) => element.closest("dd") !== null),
    ).toBe(true);
  });

  test("the health screen shows the desktop's engine and browser", async ({
    page,
  }) => {
    const { qr } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);
    await page.goto(`${PHONE}health`);

    await expect(page.getByRole("heading", { name: "Health" })).toBeVisible();
    await expect(page.getByText("0.1.0-e2e")).toBeVisible();
  });

  test("with the desktop off, the phone says it is offline and when it was last seen, never zero", async ({
    page,
  }) => {
    const { qr, control } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);
    await page.goto(PHONE);
    await expect(
      page.getByRole("heading", { name: "Your numbers" }),
    ).toBeVisible();

    // The desktop goes quiet: the next read gets no answer at all, and the phone keeps the last time it answered.
    control.answering = false;
    await page.goto(PHONE);

    await expect(
      page.getByRole("heading", { name: "Your computer is offline" }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Last seen/u)).toBeVisible();
    await expect(page.locator("dd")).toHaveCount(0);
  });

  test("notifications that are refused say so plainly", async ({ page }) => {
    await page.addInitScript(() => {
      Notification.requestPermission = async () => {
        await Promise.resolve();

        return "denied";
      };
    });
    const { qr } = await fakeDesktop(page);

    await pairThroughTheScreen(page, qr);
    await page.goto(PHONE);
    await page.getByRole("button", { name: "Turn on notifications" }).click();

    await expect(
      page.getByText("Notifications are blocked for this site."),
    ).toBeVisible();
  });

  test("the phone shell and its service worker are served under /app", async ({
    page,
  }) => {
    const response = await page.goto(`${PHONE}ready`);

    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("navigation", { name: "Phone sections" }),
    ).toBeVisible();
  });

  // One test per size and scheme: each captures the Today and Ready screens for the pull request.
  for (const scheme of ["light", "dark"] as const) {
    for (const width of [390, 1280] as const) {
      test(`screenshots at ${String(width)} px, ${scheme}`, async ({
        page,
      }) => {
        const { qr } = await fakeDesktop(page);

        await pairThroughTheScreen(page, qr);
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(PHONE);
        await expect(
          page.getByRole("heading", { name: "Your numbers" }),
        ).toBeVisible();
        await shot(page, `today-${String(width)}-${scheme}`);
        await page.goto(`${PHONE}ready`);
        await expect(page.getByText("Support Engineer")).toBeVisible();
        await shot(page, `ready-${String(width)}-${scheme}`);
      });
    }
  }
});
