/**
 * In-app updates for the desktop shell: when to check, when an update is ready, and when a restart is allowed.
 *
 * The rules, in plain words:
 * - The app checks about ten seconds after launch and then every six hours. Nothing else starts a check except the
 *   person pressing "Check for updates".
 * - An update that exists is downloaded straight away. Nothing is installed or restarted by a check or a download.
 * - Only the person's own Restart click installs and relaunches, and never while an application is submitting.
 * - Failures are quiet: they are recorded for Settings and never shown as a modal.
 *
 * This module has no Tauri or React imports, so the rules are unit-tested with a fake updater (`app-updates-runtime.ts`
 * holds the real one).
 */

/** The first automatic check, in milliseconds after the UI starts. */
export const UPDATE_FIRST_CHECK_MS = 10_000;

/** How often the app checks again, in milliseconds (six hours). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** An update the feed offers. `download` fetches and verifies it; `install` applies it on the next restart. */
export interface PendingUpdate {
  readonly version: string;
  readonly download: () => Promise<void>;
  readonly install: () => Promise<void>;
}

/** What the controller needs from the outside world. The production port wraps Tauri; tests pass a fake. */
export interface UpdatePort {
  /** The version of the running app. */
  readonly currentVersion: () => Promise<string>;
  /** Asks the feed. Resolves to the offered update, or null when the app is up to date. */
  readonly check: () => Promise<PendingUpdate | null>;
  /** True while an application is in the submit pipeline (`filling`, `verifying` or `submitting`). */
  readonly submissionRunning: () => Promise<boolean>;
  /** Restarts the app. Only called after `install`. */
  readonly relaunch: () => Promise<void>;
}

/** The timer functions the controller uses, injected so tests can drive time by hand. */
export interface UpdateTimers {
  readonly setTimeout: (run: () => void, ms: number) => void;
  readonly setInterval: (run: () => void, ms: number) => void;
}

/** How the last check ended. `ready` means an update was found and downloaded. */
export type UpdateOutcome = "up-to-date" | "ready" | "failed";

/** A notice the banner or Settings shows in plain words. */
export type UpdateNotice = "restart-blocked" | "install-failed" | null;

/** Everything the screens read. A new object is made on every change, so React can compare by reference. */
export interface UpdateSnapshot {
  /** False in dev and e2e builds, which never check. */
  readonly enabled: boolean;
  /** The running version, or null until it is read (or when updates are disabled). */
  readonly currentVersion: string | null;
  /** `checking` and `downloading` are background work; `installing` is a restart in progress. */
  readonly phase: "idle" | "checking" | "downloading" | "installing";
  /** The version downloaded and waiting for Restart, or null. */
  readonly readyVersion: string | null;
  /** The last check, with the time it ended, or null before the first one. */
  readonly lastCheck: {
    readonly at: number;
    readonly outcome: UpdateOutcome;
  } | null;
  readonly notice: UpdateNotice;
  /** True after the person chose Later for this session. */
  readonly bannerDismissed: boolean;
}

/** The controller the screens use. */
export interface UpdateController {
  readonly getSnapshot: () => UpdateSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** Starts the scheduled checks. Safe to call more than once. */
  readonly start: () => void;
  /** Checks now, unless a check, download or restart is already running or an update is already ready. */
  readonly checkNow: () => Promise<void>;
  /** Installs and relaunches, but only when an update is ready and no application is submitting. */
  readonly restart: () => Promise<void>;
  /** Hides the banner for this session. */
  readonly dismissBanner: () => void;
}

/**
 * Builds the update controller.
 * @param options The port, whether updates are enabled in this build, the clock and the timers.
 * @param options.port What the controller asks the updater and the engine.
 * @param options.enabled False in dev and e2e builds, where nothing is checked.
 * @param options.now The clock, in milliseconds since the epoch.
 * @param options.timers The timer functions.
 * @returns The controller.
 */
export function createUpdateController(options: {
  readonly port: UpdatePort;
  readonly enabled: boolean;
  readonly now: () => number;
  readonly timers: UpdateTimers;
}): UpdateController {
  const { port, enabled, now, timers } = options;
  const listeners = new Set<() => void>();
  let pending: PendingUpdate | null = null;
  let started = false;

  let snapshot: UpdateSnapshot = {
    enabled,
    currentVersion: null,
    phase: "idle",
    readyVersion: null,
    lastCheck: null,
    notice: null,
    bannerDismissed: false,
  };

  /**
   * Replaces the snapshot and tells every listener.
   * @param patch The fields that change.
   */
  function update(patch: Partial<UpdateSnapshot>): void {
    snapshot = { ...snapshot, ...patch };

    for (const listener of listeners) {
      listener();
    }
  }

  /**
   * Ends a check with an outcome and the time it ended.
   * @param outcome How the check ended.
   */
  function finishCheck(outcome: UpdateOutcome): void {
    update({ phase: "idle", lastCheck: { at: now(), outcome } });
  }

  /** Looks for an update and downloads it in the background. Failures are recorded, never thrown. */
  async function checkNow(): Promise<void> {
    if (
      !enabled ||
      snapshot.phase !== "idle" ||
      snapshot.readyVersion !== null
    ) {
      return;
    }

    update({ phase: "checking", notice: null });

    let offered: PendingUpdate | null;

    try {
      offered = await port.check();
    } catch {
      finishCheck("failed");

      return;
    }

    if (offered === null) {
      finishCheck("up-to-date");

      return;
    }

    update({ phase: "downloading" });

    try {
      await offered.download();
    } catch {
      finishCheck("failed");

      return;
    }

    pending = offered;
    update({
      phase: "idle",
      readyVersion: offered.version,
      lastCheck: { at: now(), outcome: "ready" },
    });
  }

  /**
   * Installs the ready update and relaunches. It asks the engine first: if an application is submitting, or the
   * engine cannot say, nothing is installed and the banner says why.
   */
  async function restart(): Promise<void> {
    if (!enabled || pending === null || snapshot.phase !== "idle") {
      return;
    }

    let blocked: boolean;

    try {
      blocked = await port.submissionRunning();
    } catch {
      blocked = true;
    }

    if (blocked) {
      update({ notice: "restart-blocked" });

      return;
    }

    update({ phase: "installing", notice: null });

    try {
      await pending.install();
      await port.relaunch();
    } catch {
      update({ phase: "idle", notice: "install-failed" });
    }
  }

  /** Reads the running version once. A failure leaves it unknown rather than showing a wrong one. */
  async function loadCurrentVersion(): Promise<void> {
    try {
      update({ currentVersion: await port.currentVersion() });
    } catch {
      update({ currentVersion: null });
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      if (!enabled || started) {
        return;
      }

      started = true;
      void loadCurrentVersion();

      timers.setTimeout(() => {
        void checkNow();
        timers.setInterval(() => {
          void checkNow();
        }, UPDATE_CHECK_INTERVAL_MS);
      }, UPDATE_FIRST_CHECK_MS);
    },
    checkNow,
    restart,
    dismissBanner() {
      update({ bannerDismissed: true });
    },
  };
}
