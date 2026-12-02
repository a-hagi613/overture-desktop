import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { loadPresets } from "camoufox";

import type { NewBrowserOptions } from "camoufox";

/**
 * The Camoufox launch configuration (`docs/SPEC.md` §4.1 and §5).
 *
 * The browser is the pinned Camoufox build `v159.0-beta.43` driven through `playwright-core` 1.64.1, in a
 * persistent profile with a pinned fingerprint and a real on-screen window. The window must never be minimised
 * or moved off-screen: Windows stops painting an occluded window and macOS App Nap freezes it, which would pause
 * the fill halfway. The Firefox preferences below turn both throttles off, and the shell holds a no-sleep
 * assertion while a fill runs (P1).
 */

/** The npm package pinned by `engine/package.json`; the spec's exact Camoufox release line. */
export const CAMOUFOX_PACKAGE_VERSION = "0.5.9";

/** The Camoufox browser build this driver ships and tests against (`docs/SPEC.md` §5). */
export const CAMOUFOX_BROWSER_BUILD = "159.0-beta.43";

/** The launcher spec Camoufox accepts for the pinned build; `camoufox fetch` installs it. */
export const CAMOUFOX_BROWSER_SPECIFIER = `official/${CAMOUFOX_BROWSER_BUILD}`;

/**
 * Firefox preferences that keep an on-screen, behind-the-app window doing work.
 *
 * `widget.windows.window_occlusion_tracking` is the Windows occlusion throttle; the two `dom.timeout.*` keys are
 * Gecko's background-timer budget. All three are disabled, so a timer that fires while the apply window sits
 * behind the app is never delayed.
 */
export const HIDDEN_WINDOW_PREFS = {
  "widget.windows.window_occlusion_tracking": false,
  "widget.windows.window_occlusion_tracking.enabled": false,
  "dom.timeout.enable_budget_timer_throttling": false,
  "dom.min_background_timeout_value": 0,
  "dom.timeout.background_throttling_max_budget": 0,
} as const;

/** Any JSON value a stored fingerprint or preset can hold. */
export type BrowserJsonValue =
  | string
  | number
  | boolean
  | null
  | BrowserJsonValue[]
  | { [key: string]: BrowserJsonValue };

/** The three OS identities Camoufox can present. */
export const CAMOUFOX_OS_VALUES = ["linux", "macos", "windows"] as const;

export type CamoufoxOs = (typeof CAMOUFOX_OS_VALUES)[number];

/** Settings the engine keeps for the one apply browser. */
export interface CamoufoxBrowserSettings {
  /** The persistent profile directory; one profile per installation (§4.1). */
  profileDir: string;
  /** `false` shows a real window; `"virtual"` runs a real window on Xvfb, which Linux tests use. */
  headless?: boolean | "virtual";
  /** Fixed window size; the window stays on screen behind the app, never minimised. */
  windowSize?: [number, number];
  /** A pinned fingerprint drawn once by the engine and stored, or null to derive one from the profile. */
  fingerprint?: Record<string, BrowserJsonValue> | null;
  /** An explicit preset instead of `fingerprint`; usually derived from the profile and OS. */
  fingerprintPreset?: Record<string, BrowserJsonValue> | null;
  /** The OS the fingerprint claims; defaults to the host OS. */
  os?: CamoufoxOs | null;
  /** The browser build to launch; `null` uses whatever build Camoufox has active. */
  browserBuild?: string | null;
  /** Extra Firefox preferences, layered over `HIDDEN_WINDOW_PREFS`. */
  firefoxUserPrefs?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * Names the host OS the way Camoufox does.
 *
 * @param platform A Node platform string, injected for tests.
 * @returns `macos`, `windows` or `linux`.
 */
export function hostCamoufoxOs(
  platform: string = process.platform,
): CamoufoxOs {
  if (platform === "darwin") {
    return "macos";
  }

  return platform === "win32" ? "windows" : "linux";
}

/**
 * Picks one bundled fingerprint preset for the profile and OS.
 *
 * The choice is a pure function of the profile path and the OS, so every launch of the same installation
 * presents the same identity while another installation presents a different one. That is the pinned
 * fingerprint §4.1 asks for: no shuffling of navigator, screen, WebGL or fonts between fills.
 *
 * @param seed A stable string, in practice the profile directory.
 * @param os The OS identity to draw.
 * @returns The preset, or null when this Camoufox copy ships no presets.
 */
export function pinnedFingerprintPreset(seed: string, os: CamoufoxOs) {
  const presets = loadPresets()?.presets?.[os];

  if (presets === undefined || presets.length === 0) {
    return null;
  }

  const digest = createHash("sha256").update(seed).digest();
  const index = (digest[0] ?? 0) % presets.length;

  return presets[index] ?? null;
}

/**
 * Builds the launch options the Camoufox launcher takes.
 *
 * `humanize: true` stays in the options because §5 names it, but Camoufox removed the built-in humanizer in
 * build 159.0-beta.35 (the launcher prints `Skipping humanize`); the engine's own 40–90 ms typing and
 * 0.5–2 s pauses (`engine/src/browser/humanize.ts`) are what actually satisfy §10.2.
 *
 * @param settings The engine's browser settings.
 * @returns Options for `Camoufox()`; this function never launches a browser.
 */
export function camoufoxLaunchOptions(
  settings: CamoufoxBrowserSettings,
): NewBrowserOptions {
  const os = settings.os ?? hostCamoufoxOs();

  const preset =
    settings.fingerprint === null || settings.fingerprint === undefined
      ? (settings.fingerprintPreset ??
        pinnedFingerprintPreset(settings.profileDir, os))
      : null;

  const options: NewBrowserOptions = {
    // §4.1: one on-screen window behind the app; "virtual" is Xvfb for tests, never the product path.
    headless: settings.headless ?? false,
    window: settings.windowSize ?? [1280, 900],
    persistent_context: true,
    user_data_dir: settings.profileDir,
    // §5 names humanize; build 159 ignores it, and the engine types and pauses on its own (§10.2).
    humanize: true,
    os,
    // The engine deliberately overrides window and fingerprint settings, and the pinned build is not the
    // npm package's paired one, so the launcher's leak warnings would only repeat what the spec ordered.
    i_know_what_im_doing: true,
    firefox_user_prefs: {
      ...HIDDEN_WINDOW_PREFS,
      ...settings.firefoxUserPrefs,
    },
  };

  const browserBuild =
    settings.browserBuild === null
      ? undefined
      : (settings.browserBuild ?? CAMOUFOX_BROWSER_BUILD);

  if (browserBuild !== undefined) {
    options.browser = browserBuild;
  }

  if (settings.fingerprint === null || settings.fingerprint === undefined) {
    if (preset !== null) {
      options.fingerprint_preset = preset;
    }
  } else {
    options.fingerprint = settings.fingerprint;
  }

  return options;
}

/**
 * The Camoufox install directory for a home directory.
 *
 * @param home The home directory; tests pass a temporary one.
 * @returns The cache directory Camoufox uses.
 */
export function camoufoxInstallDir(home: string = homedir()) {
  return join(home, ".cache", "camoufox");
}

/**
 * Whether the pinned browser build is installed for a home directory.
 *
 * Camoufox stores builds under `<install>/browsers/official/<version>-<build>-<sha>`. Tests use this to decide
 * whether the browser half can run instead of downloading a browser inside a unit test.
 *
 * @param build The build prefix to look for.
 * @param home The home directory to read.
 * @returns True when a matching build directory exists.
 */
export function camoufoxBuildInstalled(
  build: string = CAMOUFOX_BROWSER_BUILD,
  home: string = homedir(),
) {
  try {
    return readdirSync(
      join(camoufoxInstallDir(home), "browsers", "official"),
    ).some((entry) => entry.startsWith(build));
  } catch {
    return false;
  }
}
