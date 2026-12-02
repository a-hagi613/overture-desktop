/**
 * Opening the system browser for desktop sign-in (`docs/SPEC.md` §11.1).
 *
 * The shell opens the sign-in page in the person's own browser, never inside the app webview: the Google
 * session and the Overture cookies belong to the browser, and the desktop only ever sees the one-time code on
 * its loopback callback.
 */

import { E2E_FIXTURE_SWITCH_ENV } from "../config.ts";
import type { ServiceEnvironment } from "../config.ts";

/** Opens one URL in the platform's default browser. */
export type BrowserOpener = (url: string) => Promise<void>;

/**
 * Opens `url` with the platform's browser, without waiting for the browser to finish.
 * @param url The sign-in URL.
 * @throws {Error} When no opener exists or it cannot be started.
 */
export async function openSystemBrowser(url: string): Promise<void> {
  const { platform } = process;
  let command: string[];

  if (platform === "win32") {
    command = ["cmd", "/c", "start", "", url];
  } else if (platform === "darwin") {
    command = ["open", url];
  } else {
    command = ["xdg-open", url];
  }

  const child = Bun.spawn({
    cmd: command,
    stderr: "ignore",
    stdin: "ignore",
    stdout: "ignore",
  });

  child.unref();

  await Promise.resolve();
}

/**
 * The opener a real run uses. An end-to-end run never launches a browser; its spec drives the loopback
 * callback itself.
 * @param env The process environment.
 * @returns The opener the sign-in service calls.
 */
export function browserOpenerFromEnvironment(
  env: ServiceEnvironment,
): BrowserOpener {
  if ((env[E2E_FIXTURE_SWITCH_ENV] ?? "").trim() === "1") {
    return async () => await Promise.resolve();
  }

  return openSystemBrowser;
}
