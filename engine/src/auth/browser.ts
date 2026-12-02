/**
 * Opening the system browser for desktop sign-in (`docs/SPEC.md` §11.1).
 *
 * The shell opens the sign-in page in the person's own browser, never inside the app webview: the Google
 * session and the Overture cookies belong to the browser, and the desktop only ever sees the one-time code on
 * its loopback callback.
 *
 * The engine is a separate Bun sidecar, so it cannot call the shell's Tauri opener plugin; it spawns the
 * platform's own opener instead. Every argv below is passed to the OS as one argument, with no shell, so the
 * sign-in URL keeps its `&`, `?` and `=` intact.
 */

import { E2E_FIXTURE_SWITCH_ENV } from "../config.ts";
import type { ServiceEnvironment } from "../config.ts";

/** Opens one URL in the platform's default browser. */
export type BrowserOpener = (url: string) => Promise<void>;

/**
 * The argv that opens `url` in the platform's default browser. Pure, so a test can prove the URL survives as
 * a single argument.
 *
 * Windows deliberately avoids `cmd /c start`: cmd.exe treats `&` as a command separator, so the sign-in URL
 * lost `&challenge=…&port=…` and the server refused it. `rundll32 url.dll,FileProtocolHandler` hands the argv
 * entry straight to ShellExecute, the same path Explorer uses, with no shell parsing. It is preferred over
 * `explorer.exe` (which reshapes its own command line and exits with a nonzero status) and over PowerShell
 * (which would need the URL quoted into a script, another injection surface).
 * @param platform The platform to build the command for (`process.platform`).
 * @param url The URL to open.
 * @returns The command and its arguments.
 */
export function browserOpenCommand(
  platform: NodeJS.Platform,
  url: string,
): string[] {
  if (platform === "win32") {
    return ["rundll32", "url.dll,FileProtocolHandler", url];
  }

  if (platform === "darwin") {
    return ["open", url];
  }

  return ["xdg-open", url];
}

/**
 * Opens `url` with the platform's browser, without waiting for the browser to finish.
 * @param url The sign-in URL.
 * @throws {Error} When no opener exists or it cannot be started.
 */
export async function openSystemBrowser(url: string): Promise<void> {
  const child = Bun.spawn({
    cmd: browserOpenCommand(process.platform, url),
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
