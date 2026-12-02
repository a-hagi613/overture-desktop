/**
 * The engine's lazy apply browser (`docs/SPEC.md` §10.3, §20).
 *
 * The Camoufox driver is deliberately kept out of the engine's boot path: `bun build --compile` embeds the
 * JavaScript but not the package's data files, so importing it at startup would crash the compiled sidecar before
 * it can answer health. These tests pin that the driver is only loaded when a submit actually needs a browser, and
 * that every `BrowserDriver` call goes to the one loaded instance.
 */

import { describe, expect, test } from "bun:test";

import type { Page } from "playwright-core";
import { z } from "zod";

import type { BrowserDriver } from "@overture/shared/browser-driver";
import type { CamoufoxDriverOptions } from "../../engine/src/browser/camoufox-driver.ts";
import { createLazyBrowserDriver } from "../../engine/src/browser/lazy-driver.ts";

const PageSchema = z.custom<Page>();

/** Lets a fake satisfy both the async-function lint rule and its no-empty-await counterpart. */
async function settle(): Promise<void> {
  await Promise.resolve();
}

const OPTIONS: CamoufoxDriverOptions = {
  headless: false,
  os: null,
  profileDir: "/tmp/overture-lazy-driver-test",
  windowSize: [1280, 900],
};

/** A stand-in driver and the calls the wrapper forwarded to it. */
interface FakeDriver {
  calls: string[];
  driver: BrowserDriver;
}

/**
 * Builds a stand-in driver that records what the wrapper forwarded.
 * @returns The driver and the call log it writes to.
 */
function fakeDriver(): FakeDriver {
  const calls: string[] = [];

  return {
    calls,
    driver: {
      close: async () => {
        calls.push("close");
        await settle();
      },
      input: async (event) => {
        calls.push(`input:${event.type}`);
        await settle();
      },
      open: async (url) => {
        calls.push(`open:${url}`);
        await settle();

        // SAFETY: the wrapper only hands the page back; this test never drives a real browser.
        return PageSchema.parse({ url });
      },
      screencast: async (on) => {
        calls.push(`screencast:${String(on)}`);
        await settle();
      },
    },
  };
}

describe("the lazy apply browser", () => {
  test("does not load the browser until a submit opens a page", async () => {
    const loaded: CamoufoxDriverOptions[] = [];
    const fake = fakeDriver();

    const browser = createLazyBrowserDriver(OPTIONS, async (options) => {
      loaded.push(options);
      await settle();

      return fake.driver;
    });

    // Constructing and closing the wrapper must not touch Camoufox: the engine boots without it.
    await browser.close();

    expect(loaded).toEqual([]);
    expect(fake.calls).toEqual([]);
  });

  test("loads one driver and forwards every call to it", async () => {
    const fake = fakeDriver();
    let loads = 0;

    const browser = createLazyBrowserDriver(OPTIONS, async () => {
      loads += 1;
      await settle();

      return fake.driver;
    });

    const page = await browser.open("https://boards.example.test/jobs/1");

    expect(page).toEqual(
      PageSchema.parse({ url: "https://boards.example.test/jobs/1" }),
    );

    await browser.screencast(true);
    await browser.input({ action: "press", key: "Enter", type: "key" });
    await browser.close();
    await browser.open("https://boards.example.test/jobs/2");

    expect(loads).toBe(1);
    expect(fake.calls).toEqual([
      "open:https://boards.example.test/jobs/1",
      "screencast:true",
      "input:key",
      "close",
      "open:https://boards.example.test/jobs/2",
    ]);
  });

  test("passes the settings the engine chose to the loaded driver", async () => {
    const fake = fakeDriver();
    const seen: CamoufoxDriverOptions[] = [];

    const browser = createLazyBrowserDriver(OPTIONS, async (options) => {
      seen.push(options);
      await settle();

      return fake.driver;
    });

    await browser.open("https://boards.example.test/jobs/1");

    expect(seen).toEqual([OPTIONS]);
  });
});
