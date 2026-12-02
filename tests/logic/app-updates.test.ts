import { describe, expect, test } from "bun:test";

import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_FIRST_CHECK_MS,
  createUpdateController,
} from "../../web/src/lib/app-updates.ts";
import type {
  PendingUpdate,
  UpdatePort,
} from "../../web/src/lib/app-updates.ts";

/** A fake timer that records what the controller scheduled and lets a test fire it. */
interface FakeTimer {
  readonly ms: number;
  readonly repeat: boolean;
  readonly run: () => void;
  cancelled: boolean;
}

/**
 * Timers the test drives by hand: nothing runs until `fire` is called.
 * @returns The fake timer set and the list of timers it has created.
 */
function fakeTimers() {
  const timers: FakeTimer[] = [];

  return {
    timers,
    api: {
      setTimeout(run: () => void, ms: number) {
        const timer: FakeTimer = { ms, repeat: false, run, cancelled: false };
        timers.push(timer);

        return timer;
      },
      setInterval(run: () => void, ms: number) {
        const timer: FakeTimer = { ms, repeat: true, run, cancelled: false };
        timers.push(timer);

        return timer;
      },
    },
  };
}

/** The calls the controller made to the updater, in order: the audit trail the guard tests read. */
type Call = "check" | "download" | "install" | "relaunch" | "submissionRunning";

interface FakeOptions {
  /** The version the feed offers, or null when the app is up to date. */
  available?: string | null;
  /** Make the check fail (offline, feed unreachable). */
  checkFails?: boolean;
  /** Make the download fail (for example a bad signature). */
  downloadFails?: boolean;
  /** Whether an application is in `submitting` when the guard asks. */
  submitting?: boolean;
  /** Whether the engine can be asked at all; a failed ask must block a restart. */
  submissionAskFails?: boolean;
}

/**
 * A fake updater port that records every call.
 * @param options What the fake feed and engine answer.
 * @returns The port and its call log.
 */
function fakePort(options: FakeOptions = {}) {
  const calls: Call[] = [];

  const port: UpdatePort = {
    async currentVersion() {
      await tick();

      return "0.1.0";
    },
    async check() {
      await tick();
      calls.push("check");

      if (options.checkFails === true) {
        throw new Error("offline");
      }

      if (options.available === null || options.available === undefined) {
        return null;
      }

      const version = options.available;

      const update: PendingUpdate = {
        version,
        async download() {
          await tick();
          calls.push("download");

          if (options.downloadFails === true) {
            throw new Error("signature does not match");
          }
        },
        async install() {
          await tick();
          calls.push("install");
        },
      };

      return update;
    },
    async submissionRunning() {
      await tick();
      calls.push("submissionRunning");

      if (options.submissionAskFails === true) {
        throw new Error("engine unreachable");
      }

      return options.submitting === true;
    },
    async relaunch() {
      await tick();
      calls.push("relaunch");
    },
  };

  return { port, calls };
}

/**
 * Yields once, so a fake answer settles the way a real network answer would.
 * @returns A promise that resolves on the next microtask.
 */
async function tick(): Promise<void> {
  await Promise.resolve();
}

/**
 * Lets pending promise callbacks run so the controller settles before a test looks at it.
 * @returns A promise that resolves after the microtask queue has drained a few times.
 */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("the update check scheduler", () => {
  test("first check runs about 10 seconds after launch, then every 6 hours", async () => {
    const { port, calls } = fakePort({ available: null });
    const { timers, api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 1000,
      timers: api,
    });

    controller.start();

    expect(UPDATE_FIRST_CHECK_MS).toBe(10_000);
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1000);
    expect(timers).toHaveLength(1);
    expect(timers[0]?.ms).toBe(10_000);
    expect(calls).toEqual([]);

    timers[0]?.run();
    await settle();

    expect(calls).toEqual(["check"]);

    const repeating = timers.find((timer) => timer.repeat);

    expect(repeating?.ms).toBe(6 * 60 * 60 * 1000);

    repeating?.run();
    await settle();

    expect(calls).toEqual(["check", "check"]);
  });

  test("start is idempotent: a second start schedules nothing new", () => {
    const { port } = fakePort({ available: null });
    const { timers, api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 0,
      timers: api,
    });

    controller.start();
    controller.start();

    expect(timers).toHaveLength(1);
  });

  test("a build that is not enabled never checks, downloads or restarts", async () => {
    const { port, calls } = fakePort({ available: "0.2.0" });
    const { timers, api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: false,
      now: () => 0,
      timers: api,
    });

    controller.start();

    expect(timers).toHaveLength(0);

    await controller.checkNow();
    await controller.restart();

    expect(calls).toEqual([]);
    expect(controller.getSnapshot().readyVersion).toBeNull();
  });
});

describe("background download and the restart guard", () => {
  test("an offered update is downloaded in the background and only then shown as ready", async () => {
    const { port, calls } = fakePort({ available: "0.2.0" });
    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 5,
      timers: api,
    });

    await controller.checkNow();

    expect(calls).toEqual(["check", "download"]);
    expect(controller.getSnapshot().readyVersion).toBe("0.2.0");
    expect(controller.getSnapshot().lastCheck).toEqual({
      at: 5,
      outcome: "ready",
    });
    // Nothing is installed or relaunched until the person asks.
    expect(calls).not.toContain("install");
    expect(calls).not.toContain("relaunch");
  });

  test("the scheduler never restarts the app on its own, even with a ready update", async () => {
    const { port, calls } = fakePort({ available: "0.2.0" });
    const { timers, api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 0,
      timers: api,
    });

    controller.start();
    timers[0]?.run();
    await settle();
    timers[1]?.run();
    await settle();

    expect(controller.getSnapshot().readyVersion).toBe("0.2.0");
    expect(calls).not.toContain("install");
    expect(calls).not.toContain("relaunch");
  });

  test("Restart installs and relaunches when no application is submitting", async () => {
    const { port, calls } = fakePort({ available: "0.2.0", submitting: false });
    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 0,
      timers: api,
    });

    await controller.checkNow();
    await controller.restart();

    expect(calls).toEqual([
      "check",
      "download",
      "submissionRunning",
      "install",
      "relaunch",
    ]);
  });

  test("Restart waits while an application is submitting: no install, no relaunch", async () => {
    const { port, calls } = fakePort({ available: "0.2.0", submitting: true });
    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 0,
      timers: api,
    });

    await controller.checkNow();
    await controller.restart();

    expect(calls).not.toContain("install");
    expect(calls).not.toContain("relaunch");
    expect(controller.getSnapshot().notice).toBe("restart-blocked");
    // The update stays ready, so the person can press Restart again when the submission ends.
    expect(controller.getSnapshot().readyVersion).toBe("0.2.0");
  });

  test("if the engine cannot say whether a submission is running, Restart still waits", async () => {
    const { port, calls } = fakePort({
      available: "0.2.0",
      submissionAskFails: true,
    });

    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 0,
      timers: api,
    });

    await controller.checkNow();
    await controller.restart();

    expect(calls).not.toContain("install");
    expect(calls).not.toContain("relaunch");
    expect(controller.getSnapshot().notice).toBe("restart-blocked");
  });
});

describe("failures stay quiet", () => {
  test("an offline check records a failed result and throws nothing", async () => {
    const { port } = fakePort({ checkFails: true });
    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 42,
      timers: api,
    });

    await controller.checkNow();

    const snapshot = controller.getSnapshot();

    expect(snapshot.lastCheck).toEqual({ at: 42, outcome: "failed" });
    expect(snapshot.readyVersion).toBeNull();
    expect(snapshot.notice).toBeNull();
    expect(snapshot.phase).toBe("idle");
  });

  test("a bad signature on download records a failed result and offers no banner", async () => {
    const { port, calls } = fakePort({
      available: "0.2.0",
      downloadFails: true,
    });

    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 1,
      timers: api,
    });

    await controller.checkNow();
    await controller.restart();

    expect(controller.getSnapshot().lastCheck?.outcome).toBe("failed");
    expect(controller.getSnapshot().readyVersion).toBeNull();
    expect(calls).not.toContain("install");
  });

  test("a check that finds nothing records up to date", async () => {
    const { port } = fakePort({ available: null });
    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 9,
      timers: api,
    });

    await controller.checkNow();

    expect(controller.getSnapshot().lastCheck).toEqual({
      at: 9,
      outcome: "up-to-date",
    });
  });

  test("a second check while one is running does not start another", async () => {
    const { port, calls } = fakePort({ available: null });
    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 0,
      timers: api,
    });

    const first = controller.checkNow();
    const second = controller.checkNow();
    await Promise.all([first, second]);

    expect(calls.filter((call) => call === "check")).toHaveLength(1);
  });

  test("Later hides the banner and keeps the ready update for Restart", async () => {
    const { port } = fakePort({ available: "0.2.0" });
    const { api } = fakeTimers();

    const controller = createUpdateController({
      port,
      enabled: true,
      now: () => 0,
      timers: api,
    });

    await controller.checkNow();
    controller.dismissBanner();

    expect(controller.getSnapshot().bannerDismissed).toBe(true);
    expect(controller.getSnapshot().readyVersion).toBe("0.2.0");
  });
});
