/**
 * The app's update controller, wired to the real world (`app-updates.ts` holds the rules).
 *
 * Where it checks:
 * - A production build inside the installed Tauri shell uses the updater and process plugins.
 * - A dev or e2e build never reaches the feed. It uses a fake port only when an end-to-end spec installs one on the
 *   page, so the banner and Settings can be tested without the network. Production builds contain no fake code: the
 *   branch is removed at build time because `import.meta.env.DEV` is false there.
 * - A plain browser (no Tauri) is never enabled.
 */

import { useSyncExternalStore } from "react";
import { z } from "zod";

import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

import { createUpdateController } from "./app-updates.ts";
import type { UpdatePort, UpdateSnapshot } from "./app-updates.ts";
import { listApplications } from "./p7-api.ts";

/** The e2e fake's config as the page hands it over. */
const FakeUpdaterConfigSchema = z.object({
  currentVersion: z.string(),
  available: z.string().nullable(),
  checkFails: z.boolean().optional(),
  downloadFails: z.boolean().optional(),
  submitting: z.boolean().optional(),
});

/** The application states that count as "a submission is running" (`docs/SPEC.md` §6, the Submitting column). */
const SUBMIT_PIPELINE_STATES = ["filling", "verifying", "submitting"] as const;

/** The page global a dev e2e spec sets to switch the fake on. Production never reads it. */
const FAKE_CONFIG_KEY = "overtureFakeUpdater" as const;

/** The page global the fake writes its call log to, so a spec can assert on what happened. */
const FAKE_CALLS_KEY = "overtureFakeUpdaterCalls" as const;

/** What the e2e fake answers. Set on the page with `addInitScript` in dev builds only. */
export type FakeUpdaterConfig = z.infer<typeof FakeUpdaterConfigSchema>;

declare global {
  interface Window {
    /** Set by an e2e spec on dev builds only; parsed by `FakeUpdaterConfigSchema` before use. */
    overtureFakeUpdater?: unknown;
    /** Written by the fake so a spec can read the calls it saw. */
    overtureFakeUpdaterCalls?: string[];
  }
}

/**
 * The fake config a spec installed on the page. Dev builds only; production never reads it.
 * @returns The config, or undefined when no spec installed one.
 */
function fakeConfigFromPage(): FakeUpdaterConfig | undefined {
  if (!import.meta.env.DEV) {
    return undefined;
  }

  const parsed = FakeUpdaterConfigSchema.safeParse(window[FAKE_CONFIG_KEY]);

  return parsed.success ? parsed.data : undefined;
}

/**
 * Yields once, so a fake answer settles the way a real one would.
 * @returns A promise that resolves on the next microtask.
 */
async function tick(): Promise<void> {
  await Promise.resolve();
}

/**
 * The real port: the Tauri updater feed and the process plugin, plus the engine's view of submissions.
 * @returns The production port.
 */
function tauriPort(): UpdatePort {
  return {
    currentVersion: async () => getVersion(),
    async check() {
      const update = await check();

      if (update === null) {
        return null;
      }

      return {
        version: update.version,
        download: async () => update.download(),
        install: async () => update.install(),
      };
    },
    async submissionRunning() {
      const lists = await Promise.all(
        SUBMIT_PIPELINE_STATES.map(async (state) => listApplications(state)),
      );

      return lists.some((list) => list.length > 0);
    },
    relaunch: async () => {
      await relaunch();
    },
  };
}

/**
 * Records one fake call on the page, where a spec can read it.
 * @param call The name of the call.
 */
function recordFakeCall(call: string): void {
  const parsed = z.array(z.string()).safeParse(window[FAKE_CALLS_KEY]);
  const calls = parsed.success ? parsed.data : [];

  calls.push(call);
  window[FAKE_CALLS_KEY] = calls;
}

/**
 * The fake port for dev and e2e builds. It answers from the config the spec installed and logs every call.
 * @param config What the fake feed and engine answer.
 * @returns A port that never touches the network.
 */
function fakePort(config: FakeUpdaterConfig): UpdatePort {
  return {
    async currentVersion() {
      await tick();

      return config.currentVersion;
    },
    async check() {
      await tick();
      recordFakeCall("check");

      if (config.checkFails === true) {
        throw new Error("fake offline");
      }

      if (config.available === null) {
        return null;
      }

      const version = config.available;

      return {
        version,
        async download() {
          await tick();
          recordFakeCall("download");

          if (config.downloadFails === true) {
            throw new Error("fake signature");
          }
        },
        async install() {
          await tick();
          recordFakeCall("install");
        },
      };
    },
    async submissionRunning() {
      await tick();
      recordFakeCall("submissionRunning");

      return config.submitting === true;
    },
    async relaunch() {
      await tick();
      recordFakeCall("relaunch");
    },
  };
}

const fakeAtStartup = fakeConfigFromPage();

/**
 * Whether this build may check for updates at all: the installed shell in a release build, or a dev/e2e build that
 * installed the fake.
 * @returns True when the controller should be enabled.
 */
function updatesEnabled(): boolean {
  if (import.meta.env.DEV) {
    return fakeAtStartup !== undefined;
  }

  return Boolean(import.meta.env.PROD) && isTauri();
}

/** The app-wide controller. Created once; the banner starts it and Settings reads it. */
export const appUpdates = createUpdateController({
  port: fakeAtStartup === undefined ? tauriPort() : fakePort(fakeAtStartup),
  enabled: updatesEnabled(),
  now: () => Date.now(),
  timers: {
    setTimeout: (run, ms) => {
      globalThis.setTimeout(run, ms);
    },
    setInterval: (run, ms) => {
      globalThis.setInterval(run, ms);
    },
  },
});

/**
 * The update snapshot the screens render. Re-renders only when something changes.
 * @returns The current update state.
 */
export function useAppUpdates(): UpdateSnapshot {
  return useSyncExternalStore(
    (listener) => appUpdates.subscribe(listener),
    () => appUpdates.getSnapshot(),
  );
}
