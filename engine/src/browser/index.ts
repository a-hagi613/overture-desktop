/**
 * The apply browser (`docs/SPEC.md` §4.1, §5, §10.3, §10.6).
 *
 * One implementation: Camoufox with the pinned Firefox prefs, a persistent profile and a pinned fingerprint.
 * The executor talks to the `BrowserDriver` interface only, so P9 can swap in a test driver without touching
 * the adapters.
 */

export {
  CAMOUFOX_BROWSER_BUILD,
  CAMOUFOX_BROWSER_SPECIFIER,
  CAMOUFOX_OS_VALUES,
  CAMOUFOX_PACKAGE_VERSION,
  camoufoxBuildInstalled,
  camoufoxInstallDir,
  camoufoxLaunchOptions,
  HIDDEN_WINDOW_PREFS,
  hostCamoufoxOs,
  pinnedFingerprintPreset,
} from "./camoufox-options.ts";

export type {
  CamoufoxBrowserSettings,
  CamoufoxOs,
} from "./camoufox-options.ts";

export {
  CamoufoxDriver,
  inputActionsFor,
  SCREENCAST_FPS,
  SCREENCAST_QUALITY,
} from "./camoufox-driver.ts";

export type { CamoufoxDriverOptions, InputAction } from "./camoufox-driver.ts";

export {
  humanPauseMs,
  humanTypeDelay,
  NATURAL_PAUSE_MAX_MS,
  NATURAL_PAUSE_MIN_MS,
  naturalPause,
  TYPING_DELAY_MAX_MS,
  TYPING_DELAY_MIN_MS,
} from "./humanize.ts";

export type { RandomSource } from "./humanize.ts";
