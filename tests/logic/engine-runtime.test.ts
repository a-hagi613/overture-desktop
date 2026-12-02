import { afterEach, describe, expect, test } from "bun:test";

import { createScheduler } from "../../engine/src/core/scheduler.ts";
import {
  createServices,
  createStubServices,
} from "../../engine/src/core/services.ts";
import { startParentWatchdog } from "../../engine/src/core/watchdog.ts";
import { mutableClock } from "./engine-fixtures.ts";

const stops: (() => void)[] = [];

function noop(): void {
  // A resolver placeholder until the deferred poll installs its own.
}

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
});

describe("§4.1 parent-PID watchdog", () => {
  test("is disabled when there is no parent id", () => {
    const watchdog = startParentWatchdog({ parentPid: null });

    expect(watchdog.check()).toBe(true);

    watchdog.stop();
  });

  test("keeps running while the parent exists", () => {
    let alive = true;
    let exits = 0;

    const watchdog = startParentWatchdog({
      parentPid: 4242,
      intervalMilliseconds: 60_000,
      isAlive: () => alive,
      onExit: () => {
        exits += 1;
      },
    });

    stops.push(watchdog.stop);

    expect(watchdog.check()).toBe(true);
    expect(exits).toBe(0);

    alive = false;

    expect(watchdog.check()).toBe(false);
    expect(watchdog.check()).toBe(false);
    expect(exits).toBe(1);
  });

  test("stops checking after stop", () => {
    let exits = 0;

    const watchdog = startParentWatchdog({
      parentPid: 4242,
      intervalMilliseconds: 60_000,
      isAlive: () => false,
      onExit: () => {
        exits += 1;
      },
    });

    watchdog.stop();

    expect(watchdog.check()).toBe(true);
    expect(exits).toBe(0);
  });
});

describe("§4.1 scheduler skeleton", () => {
  test("polls at most every 30 minutes and asks the submit seam every tick", async () => {
    const clock = mutableClock("2026-12-01T10:00:00.000Z");
    let polls = 0;
    let submits = 0;

    const services = createServices({
      sources: {
        poll: async () => {
          polls += 1;
          await Promise.resolve();

          return { found: 3, dropped: 1 };
        },
        recheck: async () => await Promise.resolve("alive"),
      },
      submit: {
        runNext: async () => {
          submits += 1;
          await Promise.resolve();

          return "none";
        },
      },
    });

    const scheduler = createScheduler({
      services,
      clock,
      intervalMilliseconds: 60_000,
    });

    const first = await scheduler.tick();

    expect(first).toEqual({
      polled: true,
      found: 3,
      dropped: 1,
      prepared: 0,
      rescored: 0,
      submit: "none",
    });
    expect(polls).toBe(1);
    expect(submits).toBe(1);

    clock.set("2026-12-01T10:10:00.000Z");
    await scheduler.tick();

    expect(polls).toBe(1);
    expect(submits).toBe(2);

    clock.set("2026-12-01T10:40:00.000Z");
    await scheduler.tick();

    expect(polls).toBe(2);
    expect(scheduler.lastPoll()).toEqual({ found: 3, dropped: 1 });
  });

  test("prunes before a poll and runs a forced poll queued behind one in flight", async () => {
    const clock = mutableClock("2026-12-01T10:00:00.000Z");
    let polls = 0;
    let prunes = 0;
    let release: () => void = noop;

    const firstPoll = new Promise<void>((resolve) => {
      release = resolve;
    });

    const scheduler = createScheduler({
      clock,
      intervalMilliseconds: 60_000,
      prune: () => {
        prunes += 1;
      },
      services: createServices({
        sources: {
          poll: async () => {
            polls += 1;

            if (polls === 1) {
              await firstPoll;
            }

            return { dropped: 0, found: 0 };
          },
          recheck: async () => await Promise.resolve("alive"),
        },
      }),
    });

    const first = scheduler.tick();

    expect(polls).toBe(1);
    expect(prunes).toBe(1);

    const queued = await scheduler.tick({ forcePoll: true });

    expect(queued.polled).toBe(false);
    expect(polls).toBe(1);

    release();
    await first;
    await Bun.sleep(10);

    expect(polls).toBe(2);
    expect(prunes).toBe(2);
  });

  test("starts and stops its timer without changing any state", () => {
    const clock = mutableClock("2026-12-01T10:00:00.000Z");

    const scheduler = createScheduler({
      services: createServices(),
      clock,
      intervalMilliseconds: 60_000,
    });

    expect(scheduler.running()).toBe(false);

    scheduler.start();

    expect(scheduler.running()).toBe(true);

    scheduler.start();

    expect(scheduler.running()).toBe(true);

    scheduler.stop();

    expect(scheduler.running()).toBe(false);
  });

  test("runs the first search at engine start, not one interval later", async () => {
    const clock = mutableClock("2026-12-01T10:00:00.000Z");
    let polls = 0;

    const scheduler = createScheduler({
      clock,
      intervalMilliseconds: 60 * 60 * 1000,
      services: createServices({
        sources: {
          poll: async () => {
            polls += 1;

            return await Promise.resolve({ dropped: 0, found: 0 });
          },
          recheck: async () => await Promise.resolve("alive"),
        },
      }),
    });

    stops.push(scheduler.stop);

    scheduler.start();
    await Bun.sleep(10);

    expect(polls).toBe(1);
    expect(scheduler.lastPoll()).toEqual({ dropped: 0, found: 0 });
  });

  test("the default stubs report that nothing is implemented yet", async () => {
    const services = createStubServices();

    expect(await services.sources.poll()).toEqual({ found: 0, dropped: 0 });
    expect(await services.sources.recheck("job_1")).toBe("unknown");
    expect(await services.prep.prepare("app_1")).toBe("skipped");
    expect(await services.submit.runNext()).toBe("none");
    expect(await services.mail.readCode(new Date())).toBeNull();
    expect(services.browser.familyReady("greenhouse")).toBe(false);
  });
});
