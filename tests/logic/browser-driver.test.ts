import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { PointerOrKeyEventSchema } from "@overture/shared/browser-driver";
import {
  camoufoxLaunchOptions,
  CAMOUFOX_BROWSER_BUILD,
  CAMOUFOX_PACKAGE_VERSION,
  HIDDEN_WINDOW_PREFS,
  hostCamoufoxOs,
  pinnedFingerprintPreset,
} from "@overture/engine/browser";
import { inputActionsFor } from "@overture/engine/browser/camoufox-driver";
import {
  humanPauseMs,
  humanTypeDelay,
  NATURAL_PAUSE_MAX_MS,
  NATURAL_PAUSE_MIN_MS,
  TYPING_DELAY_MAX_MS,
  TYPING_DELAY_MIN_MS,
} from "@overture/engine/browser/humanize";

const root = join(import.meta.dir, "..", "..");

const EngineManifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

const PROFILE = join(tmpdir(), "overture-browser-test");
const OTHER_PROFILE = join(tmpdir(), "overture-browser-test-2");

describe("§5 Camoufox pins", () => {
  test("keeps camoufox 0.5.9 and playwright-core 1.64.1 exact", () => {
    const manifest = EngineManifestSchema.parse(
      JSON.parse(readFileSync(join(root, "engine", "package.json"), "utf8")),
    );

    expect(manifest.dependencies?.["camoufox"]).toBe(CAMOUFOX_PACKAGE_VERSION);
    expect(manifest.dependencies?.["playwright-core"]).toBe("1.64.1");
  });

  test("names the pinned browser build", () => {
    expect(CAMOUFOX_BROWSER_BUILD).toBe("159.0-beta.43");
  });
});

describe("§4.1 hidden-window rules", () => {
  test("disables Windows occlusion tracking and background timer throttling", () => {
    expect(
      HIDDEN_WINDOW_PREFS["widget.windows.window_occlusion_tracking"],
    ).toBe(false);
    expect(
      HIDDEN_WINDOW_PREFS["widget.windows.window_occlusion_tracking.enabled"],
    ).toBe(false);
    expect(
      HIDDEN_WINDOW_PREFS["dom.timeout.enable_budget_timer_throttling"],
    ).toBe(false);
    expect(HIDDEN_WINDOW_PREFS["dom.min_background_timeout_value"]).toBe(0);
  });

  test("builds an on-screen, persistent, humanized launch", () => {
    const options = camoufoxLaunchOptions({ profileDir: PROFILE });

    expect(options.headless).toBe(false);
    expect(options.window).toEqual([1280, 900]);
    expect(options.persistent_context).toBe(true);
    expect(options.user_data_dir).toBe(PROFILE);
    expect(options.humanize).toBe(true);
    expect(options.browser).toBe(CAMOUFOX_BROWSER_BUILD);
    expect(options.firefox_user_prefs).toMatchObject(HIDDEN_WINDOW_PREFS);
  });

  test("layers caller preferences over the hidden-window defaults", () => {
    const options = camoufoxLaunchOptions({
      profileDir: PROFILE,
      firefoxUserPrefs: { "dom.min_background_timeout_value": 1000 },
    });

    expect(options.firefox_user_prefs).toMatchObject({
      ...HIDDEN_WINDOW_PREFS,
      "dom.min_background_timeout_value": 1000,
    });
  });

  test("uses a stored fingerprint instead of drawing a new preset", () => {
    const fingerprint = { navigator: { userAgent: "Mozilla/5.0 sample" } };
    const options = camoufoxLaunchOptions({ fingerprint, profileDir: PROFILE });

    expect(options.fingerprint).toEqual(fingerprint);
    expect(options.fingerprint_preset).toBeUndefined();
  });

  test("can launch the active build instead of the pinned one", () => {
    const options = camoufoxLaunchOptions({
      browserBuild: null,
      profileDir: PROFILE,
    });

    expect(options.browser).toBeUndefined();
  });

  test("pins one fingerprint preset for the profile", () => {
    const first = pinnedFingerprintPreset(PROFILE, "linux");
    const again = pinnedFingerprintPreset(PROFILE, "linux");

    expect(first).not.toBeNull();
    expect(again).toEqual(first);
  });

  test("gives another profile its own preset", () => {
    const first = pinnedFingerprintPreset(PROFILE, "linux");
    const second = pinnedFingerprintPreset(OTHER_PROFILE, "linux");

    expect(second).toEqual(pinnedFingerprintPreset(OTHER_PROFILE, "linux"));
    expect(first === null || second === null ? true : first !== second).toBe(
      true,
    );
  });

  test("maps the host platform onto Camoufox's OS names", () => {
    expect(hostCamoufoxOs("darwin")).toBe("macos");
    expect(hostCamoufoxOs("win32")).toBe("windows");
    expect(hostCamoufoxOs("linux")).toBe("linux");
    expect(hostCamoufoxOs("freebsd")).toBe("linux");
  });
});

describe("§10.6 Live view input mapping", () => {
  test("maps pointer move, down, up and click", () => {
    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({
          type: "pointer",
          action: "move",
          x: 10,
          y: 20,
        }),
      ),
    ).toEqual([{ kind: "move", x: 10, y: 20 }]);

    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({
          type: "pointer",
          action: "down",
          x: 10,
          y: 20,
          button: "right",
        }),
      ),
    ).toEqual([{ kind: "down", x: 10, y: 20, button: "right" }]);

    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({
          type: "pointer",
          action: "up",
          x: 1,
          y: 2,
        }),
      ),
    ).toEqual([{ button: "left", kind: "up", x: 1, y: 2 }]);

    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({
          type: "pointer",
          action: "click",
          x: 3,
          y: 4,
        }),
      ),
    ).toEqual([{ button: "left", kind: "click", x: 3, y: 4 }]);
  });

  test("maps key press, down and up", () => {
    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({
          type: "key",
          action: "press",
          key: "Tab",
        }),
      ),
    ).toEqual([{ key: "Tab", kind: "press" }]);

    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({
          type: "key",
          action: "down",
          key: "a",
        }),
      ),
    ).toEqual([{ key: "a", kind: "keyDown" }]);

    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({ type: "key", action: "up", key: "a" }),
      ),
    ).toEqual([{ key: "a", kind: "keyUp" }]);
  });

  test("maps typed text", () => {
    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({ type: "text", text: "hello" }),
      ),
    ).toEqual([{ kind: "text", text: "hello" }]);
  });

  test("moves the pointer before a wheel scroll", () => {
    expect(
      inputActionsFor(
        PointerOrKeyEventSchema.parse({
          type: "scroll",
          x: 5,
          y: 6,
          deltaX: 0,
          deltaY: 120,
        }),
      ),
    ).toEqual([
      { kind: "move", x: 5, y: 6 },
      { deltaX: 0, deltaY: 120, kind: "scroll", x: 5, y: 6 },
    ]);
  });
});

describe("§10.2 human behaviour", () => {
  test("types at 40–90 ms per character with jitter", () => {
    expect(humanTypeDelay(() => 0)).toBe(TYPING_DELAY_MIN_MS);
    expect(humanTypeDelay(() => 1)).toBe(TYPING_DELAY_MAX_MS);
    expect(humanTypeDelay(() => 0.5)).toBe(
      Math.round((TYPING_DELAY_MIN_MS + TYPING_DELAY_MAX_MS) / 2),
    );

    for (const random of [0, 0.1, 0.33, 0.5, 0.75, 0.99, 1]) {
      const delay = humanTypeDelay(() => random);

      expect(delay).toBeGreaterThanOrEqual(TYPING_DELAY_MIN_MS);
      expect(delay).toBeLessThanOrEqual(TYPING_DELAY_MAX_MS);
    }
  });

  test("pauses 0.5–2 s between actions", () => {
    expect(humanPauseMs(() => 0)).toBe(NATURAL_PAUSE_MIN_MS);
    expect(humanPauseMs(() => 1)).toBe(NATURAL_PAUSE_MAX_MS);

    for (const random of [0, 0.25, 0.5, 0.75, 1]) {
      const pause = humanPauseMs(() => random);

      expect(pause).toBeGreaterThanOrEqual(NATURAL_PAUSE_MIN_MS);
      expect(pause).toBeLessThanOrEqual(NATURAL_PAUSE_MAX_MS);
    }
  });
});
