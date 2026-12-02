import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "../../engine/src/browser/index.ts";
import type { AdapterPlan } from "../../engine/src/ats/index.ts";
import { greenhouseAdapter } from "../../engine/src/ats/greenhouse/adapter.ts";
import { greenhouseBoardUrl } from "../../engine/src/ats/greenhouse/board-url.ts";
import { startGreenhouseFixtureBoard } from "../logic/greenhouse-fixture-server.ts";

/**
 * S4: the Greenhouse fixture suite through the real Camoufox driver (`docs/SPEC.md` §10.2–§10.6, §20).
 *
 * This is the browser-level proof: read → fill → screencast → verify against a local PII-free board, with no
 * Submit click ever sent. It runs under the Playwright runner but drives the engine's own `BrowserDriver`, so
 * the pinned browser is the one the product uses. Without the pinned Camoufox build the spec skips instead of
 * downloading a browser inside a test run.
 */
test.describe.configure({ mode: "serial" });

const browserReady = camoufoxBuildInstalled();

test.skip(
  !browserReady,
  "the pinned Camoufox build is not installed (run `camoufox fetch official/159.0-beta.43`)",
);

const SCREENSHOT_DIR = join(process.cwd(), "test-results");

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const FIELDS: AdapterPlan["fields"] = [
  {
    answer: "Jane",
    fieldName: "first_name",
    fieldType: "text",
    label: "First Name",
    options: [],
    required: true,
  },
  {
    answer: "Doe",
    fieldName: "last_name",
    fieldType: "text",
    label: "Last Name",
    options: [],
    required: true,
  },
  {
    answer: "jane.doe@example.test",
    fieldName: "email",
    fieldType: "email",
    label: "Email",
    options: [],
    required: true,
  },
  {
    answer: "5550100100",
    fieldName: "phone",
    fieldType: "phone",
    label: "Phone",
    options: [],
    required: false,
  },
  {
    answer: null,
    fieldName: "resume",
    fieldType: "file",
    label: "Resume/CV",
    options: [],
    required: true,
  },
  {
    answer: "I would like to join the sample team.",
    fieldName: "cover_letter_text",
    fieldType: "textarea",
    label: "Cover Letter",
    options: [],
    required: false,
  },
];

test("fills, screencasts and verifies the Greenhouse fixture without submitting", async () => {
  test.setTimeout(240_000);
  mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const board = await startGreenhouseFixtureBoard();
  const profileDir = mkdtempSync(join(tmpdir(), "overture-greenhouse-e2e-"));

  const driver = new CamoufoxDriver({
    headless: "virtual",
    os: "linux",
    profileDir,
    windowSize: [1280, 900],
  });

  try {
    const url = greenhouseBoardUrl({
      atsJobId: "7006005001",
      boardToken: "sampleco",
      origin: board.url,
      region: "us",
    });

    const plan: AdapterPlan = {
      fields: FIELDS,
      resume: {
        bytes: RESUME_BYTES,
        fieldName: "resume",
        filename: "jane-doe-resume.pdf",
      },
      url,
    };

    const page = await driver.open(url);
    const frames: number[] = [];

    await driver.screencast(true, (jpeg) => {
      frames.push(jpeg.byteLength);
    });

    const filled = await greenhouseAdapter.fill(page, plan);
    const verified = await greenhouseAdapter.verify(page, plan);

    await page.screenshot({
      fullPage: true,
      path: join(SCREENSHOT_DIR, "greenhouse-standard.png"),
    });
    await driver.screencast(false);

    expect(filled.formFound).toBe(true);
    expect(filled.failures).toEqual([]);
    expect(verified.outcome).toBe("ok");
    expect(verified.problems).toEqual([]);
    expect(verified.captcha.present).toBe(false);

    expect(frames.length).toBeGreaterThan(0);
    expect(await page.locator("#first_name").inputValue()).toBe("Jane");
    expect(
      await page
        .locator("#resume")
        .evaluate((input) =>
          input instanceof HTMLInputElement ? (input.files?.length ?? 0) : 0,
        ),
    ).toBe(1);

    // §2.8: never submit a real application from the devbox. The fixture board saw no submit at all.
    expect(board.state.submissions).toBe(0);
  } finally {
    await driver.close();
    await board.close();
    rmSync(profileDir, { force: true, recursive: true });
  }
});

test("detects the captcha fixture without solving it", async () => {
  test.setTimeout(240_000);

  const board = await startGreenhouseFixtureBoard();

  const profileDir = mkdtempSync(
    join(tmpdir(), "overture-greenhouse-captcha-"),
  );

  const driver = new CamoufoxDriver({
    headless: "virtual",
    os: "linux",
    profileDir,
    windowSize: [1280, 900],
  });

  try {
    const url = greenhouseBoardUrl({
      atsJobId: "7006005004",
      boardToken: "sampleco",
      origin: board.url,
      region: "us",
    });

    const page = await driver.open(url);
    const captcha = await greenhouseAdapter.captcha(page);

    expect(captcha).toEqual({ present: true, provider: "hcaptcha" });
    expect(board.state.submissions).toBe(0);
  } finally {
    await driver.close();
    await board.close();
    rmSync(profileDir, { force: true, recursive: true });
  }
});
