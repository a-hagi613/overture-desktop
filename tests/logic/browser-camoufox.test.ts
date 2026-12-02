import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchOptions } from "camoufox";

import {
  camoufoxBuildInstalled,
  camoufoxLaunchOptions,
  CamoufoxDriver,
  HIDDEN_WINDOW_PREFS,
} from "@overture/engine/browser";

/**
 * The Camoufox driver proof (S4, `docs/SPEC.md` §10.3, §10.6).
 *
 * These tests launch the pinned browser, so they run only when that build is installed (`camoufox fetch
 * official/159.0-beta.43`). CI installs it in the browser job; a plain `bun test` on a machine without the
 * browser skips them instead of downloading 1.3 GB inside a unit test.
 */
setDefaultTimeout(180_000);

const browserReady = camoufoxBuildInstalled();

const PAGE_HTML = `<!doctype html><html><body>
<h1 id="title">live</h1>
<button id="counter" onclick="document.getElementById('result').textContent = 'clicked'">Count</button>
<input id="typed" />
<p id="result"></p>
</body></html>`;

const describeBrowser = browserReady ? describe : describe.skip;

describeBrowser("§10.3 Camoufox BrowserDriver", () => {
  let driver: CamoufoxDriver;
  let profileDir: string;

  beforeAll(() => {
    profileDir = mkdtempSync(join(tmpdir(), "overture-camoufox-"));

    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1024, 768],
    });
  });

  afterAll(async () => {
    await driver.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  test("launches the pinned build with humanize and the hidden-window prefs", async () => {
    const wanted = camoufoxLaunchOptions({ profileDir });
    const effective = await launchOptions({ ...wanted, headless: false });

    expect(wanted.humanize).toBe(true);
    expect(effective["firefoxUserPrefs"]).toMatchObject(HIDDEN_WINDOW_PREFS);
    expect(effective["executablePath"]).toContain("159.0-beta.43");
  });

  test("opens a page and reads the DOM", async () => {
    const page = await driver.open(
      `data:text/html,${encodeURIComponent(PAGE_HTML)}`,
    );

    expect(await page.locator("#title").textContent()).toBe("live");
  });

  test("keeps one page at a time", async () => {
    const first = await driver.open(
      `data:text/html,${encodeURIComponent(PAGE_HTML)}`,
    );

    const second = await driver.open(
      `data:text/html,${encodeURIComponent(PAGE_HTML)}`,
    );

    expect(second).toBe(first);
    expect(second.context().pages()).toHaveLength(1);
  });

  test("delivers JPEG screencast frames while the Live panel is open (§10.6)", async () => {
    const page = await driver.open(
      `data:text/html,${encodeURIComponent(PAGE_HTML)}`,
    );

    const frames: Uint8Array[] = [];

    await driver.screencast(true, (jpeg) => {
      frames.push(jpeg);
    });

    await page.mouse.move(100, 100);
    await page.waitForTimeout(800);
    await page.mouse.click(120, 140);
    await page.waitForTimeout(800);
    await driver.screencast(false);

    expect(frames.length).toBeGreaterThan(0);

    const [first] = frames;

    expect(first?.byteLength).toBeGreaterThan(0);
    expect(first?.[0]).toBe(0xff);
    expect(first?.[1]).toBe(0xd8);
  });

  test("replays Live view pointer and key input (§10.6)", async () => {
    const page = await driver.open(
      `data:text/html,${encodeURIComponent(PAGE_HTML)}`,
    );

    const button = await page.locator("#counter").boundingBox();
    const input = await page.locator("#typed").boundingBox();

    if (button === null || input === null) {
      throw new Error("fixture controls are not laid out");
    }

    await driver.input({
      action: "click",
      button: "left",
      type: "pointer",
      x: button.x + button.width / 2,
      y: button.y + button.height / 2,
    });
    await driver.input({
      action: "click",
      button: "left",
      type: "pointer",
      x: input.x + input.width / 2,
      y: input.y + input.height / 2,
    });
    await driver.input({ text: "typed live", type: "text" });
    await driver.input({ action: "press", key: "End", type: "key" });
    await driver.input({ action: "press", key: "!", type: "key" });

    expect(await page.locator("#result").textContent()).toBe("clicked");
    expect(await page.locator("#typed").inputValue()).toBe("typed live!");
  });

  test("stops a running screencast and closes idempotently", async () => {
    const page = await driver.open(
      `data:text/html,${encodeURIComponent(PAGE_HTML)}`,
    );

    await driver.screencast(true, () => undefined);
    await driver.screencast(false);
    await driver.screencast(false);

    expect(page.isClosed()).toBe(false);

    await driver.close();
    await driver.close();

    expect(page.isClosed()).toBe(true);
  });
});
