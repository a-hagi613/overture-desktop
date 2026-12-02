/**
 * The engine's one apply browser, loaded on first use (`docs/SPEC.md` §10.3).
 *
 * `bun build --compile` embeds JavaScript but not the Camoufox package's data files, so a static import at the
 * engine entry would crash the compiled sidecar before it answers health (and would drag `chromium-bidi`, an
 * optional `playwright-core` dependency that is not installed, into the bundle). The wrapper keeps the package out
 * of the boot path: the engine starts, and the browser is imported only when a submit actually opens a page.
 */

import type { BrowserDriver } from "@overture/shared/browser-driver";

import type { CamoufoxDriverOptions } from "./camoufox-driver.ts";

/** Builds the real driver, importing Camoufox at that moment. */
export type CamoufoxDriverLoader = (
  options: CamoufoxDriverOptions,
) => Promise<BrowserDriver>;

/**
 * The production loader: one dynamic import, evaluated on the first submit.
 * @param options The browser settings the engine chose.
 * @returns The real Camoufox driver.
 */
export const loadCamoufoxDriver: CamoufoxDriverLoader = async (options) => {
  const { CamoufoxDriver } = await import("./camoufox-driver.ts");

  return new CamoufoxDriver(options);
};

/**
 * Wraps the Camoufox driver so nothing about it is imported until a page is needed.
 *
 * The driver is created once and reused: its `close` releases the profile lock and a later `open` launches again.
 * A `close` before any `open` is a no-op, so a shutdown never pays for the browser.
 *
 * @param options The browser settings the engine chose.
 * @param load The loader, injectable so a test never starts a browser.
 * @returns The driver the executor and the Live view hub talk to.
 */
export function createLazyBrowserDriver(
  options: CamoufoxDriverOptions,
  load: CamoufoxDriverLoader = loadCamoufoxDriver,
): BrowserDriver {
  let pending: Promise<BrowserDriver> | null = null;

  const driver = async (): Promise<BrowserDriver> =>
    await (pending ??= load(options));

  return {
    open: async (url) => await (await driver()).open(url),
    screencast: async (on, onFrame) => {
      await (await driver()).screencast(on, onFrame);
    },
    input: async (event) => {
      await (await driver()).input(event);
    },
    close: async () => {
      if (pending === null) {
        return;
      }

      await (await pending).close();
    },
  };
}
