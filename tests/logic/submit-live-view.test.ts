import { describe, expect, test } from "bun:test";

import type {
  BrowserDriver,
  PointerOrKeyEvent,
} from "@overture/shared/browser-driver";
import type { Page } from "playwright-core";

import { createLiveViewHub } from "../../engine/src/submit/live-view.ts";

class FakeDriver implements BrowserDriver {
  frames: ((jpeg: Uint8Array) => void)[] = [];
  inputEvents: PointerOrKeyEvent[] = [];
  screencastOn = false;

  async open(): Promise<Page> {
    await Promise.resolve();

    throw new Error("not used");
  }

  async screencast(on: boolean, onFrame?: (jpeg: Uint8Array) => void) {
    await Promise.resolve();

    this.screencastOn = on;

    if (on && onFrame !== undefined) {
      this.frames.push(onFrame);
    }
  }

  async input(event: PointerOrKeyEvent) {
    await Promise.resolve();

    this.inputEvents.push(event);
  }

  async close() {
    await Promise.resolve();

    this.screencastOn = false;
  }

  emit(jpeg: Uint8Array) {
    for (const frame of this.frames) {
      frame(jpeg);
    }
  }
}

const clock = { now: () => new Date("2026-12-02T10:00:00.000Z") };

/** §10.6: frames only while a panel is open, and the wheel only while a take-over is active. */
describe("§10.6 the Live view hub", () => {
  test("streams frames only to subscribers", async () => {
    const hub = createLiveViewHub({ clock });
    const driver = new FakeDriver();
    const seen: string[] = [];

    const unsubscribe = hub.subscribe((message) => {
      seen.push(message.type);
    });

    await hub.begin("app-1", driver);

    expect(hub.activeApplicationId()).toBe("app-1");
    expect(driver.screencastOn).toBe(true);

    driver.emit(new Uint8Array([1, 2, 3]));

    expect(seen).toEqual(["frame"]);

    unsubscribe();
    driver.emit(new Uint8Array([4]));

    expect(seen).toEqual(["frame"]);

    const ended: string[] = [];
    hub.subscribe((message) => {
      ended.push(message.type);
    });

    // The new panel first receives the latest frame (so it is not blank), then the end.
    expect(ended).toEqual(["frame"]);

    await hub.end("done");

    expect(driver.screencastOn).toBe(false);
    expect(ended).toEqual(["frame", "ended"]);
  });

  test("forwards input only after take-over, and returns it on hand-back", async () => {
    const hub = createLiveViewHub({ clock });
    const driver = new FakeDriver();
    const seen: string[] = [];

    hub.subscribe((message) => {
      seen.push(message.type);
    });
    await hub.begin("app-1", driver);

    const click: PointerOrKeyEvent = {
      action: "click",
      button: "left",
      type: "pointer",
      x: 10,
      y: 20,
    };

    await hub.input(click);

    expect(driver.inputEvents).toEqual([]);

    expect(hub.takeOver("other")).toBe(false);
    expect(hub.takeOver("app-1")).toBe(true);
    expect(hub.takenOver()).toBe(true);
    expect(seen).toContain("take-over");

    await hub.input(click);

    expect(driver.inputEvents).toEqual([click]);

    expect(hub.handBack("app-1")).toBe(true);
    expect(hub.takenOver()).toBe(false);
    expect(seen).toContain("hand-back");

    await hub.input(click);

    expect(driver.inputEvents).toHaveLength(1);
  });

  test("a panel that joins mid take-over learns it immediately", async () => {
    const hub = createLiveViewHub({ clock });
    const driver = new FakeDriver();

    await hub.begin("app-1", driver);
    hub.takeOver("app-1");

    const seen: string[] = [];

    hub.subscribe((message) => {
      seen.push(message.type);
    });

    expect(seen).toEqual(["take-over"]);
  });

  test("a panel that joins after the last frame sees it at once", async () => {
    const hub = createLiveViewHub({ clock });
    const driver = new FakeDriver();

    // The executor fills the form before the person opens the panel, so the first frame is gone unless the hub
    // hands the latest one to the panel that joins later (§10.6).
    await hub.begin("app-1", driver);
    driver.emit(new Uint8Array([7, 8, 9]));

    const seen: {
      jpeg: string | undefined;
      type: string;
    }[] = [];

    hub.subscribe((message) => {
      seen.push({
        jpeg: message.type === "frame" ? message.jpeg : undefined,
        type: message.type,
      });
    });

    expect(seen).toEqual([
      {
        jpeg: Buffer.from(new Uint8Array([7, 8, 9])).toString("base64"),
        type: "frame",
      },
    ]);

    // A later frame is published normally, never duplicated.
    driver.emit(new Uint8Array([10]));

    expect(seen).toHaveLength(2);
  });
});
