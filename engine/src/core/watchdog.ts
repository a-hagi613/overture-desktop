/**
 * The parent-PID watchdog (`docs/SPEC.md` §4.1).
 *
 * The Tauri shell spawns the engine and kills it on exit, but a crash in the shell must not leave an orphaned
 * engine holding the database and the browser profile. The engine checks every five seconds whether its parent
 * still exists and exits cleanly when it does not. Tests inject the liveness probe and call `check` directly.
 */

/** The default check interval from §4.1. */
export const WATCHDOG_INTERVAL_MILLISECONDS = 5000;

/** The watchdog's handle. */
export interface ParentWatchdog {
  /** Runs one parent check; returns whether the engine may keep running. */
  check: () => boolean;
  /** Stops the timer. */
  stop: () => void;
}

/** The watchdog's inputs; every field is injectable for tests. */
export interface WatchdogOptions {
  /** The parent process id; null or undefined disables the watchdog. */
  parentPid?: number | null;
  /** How often to check; defaults to 5000 ms. */
  intervalMilliseconds?: number;
  /** Whether a pid is alive; defaults to `process.kill(pid, 0)`. */
  isAlive?: (pid: number) => boolean;
  /** Called once when the parent is gone; defaults to a clean `process.exit(0)`. */
  onExit?: () => void;
}

/**
 * The default liveness probe.
 * @param pid The process id.
 * @returns True while the process exists.
 */
export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EPERM") {
      return true;
    }

    return false;
  }
}

/**
 * Starts watching the parent process.
 * @param options The pid, interval and injectable probes.
 * @returns The handle; a disabled watchdog is a no-op that always allows running.
 */
export function startParentWatchdog(options: WatchdogOptions): ParentWatchdog {
  const parentPid = options.parentPid ?? null;

  if (parentPid === null || parentPid <= 0) {
    return { check: () => true, stop: () => undefined };
  }

  const isAlive = options.isAlive ?? processIsAlive;

  const onExit =
    options.onExit ??
    (() => {
      process.kill(process.pid, "SIGTERM");
    });

  const interval =
    options.intervalMilliseconds ?? WATCHDOG_INTERVAL_MILLISECONDS;

  let stopped = false;
  let fired = false;

  const check = (): boolean => {
    if (stopped) {
      return true;
    }

    if (isAlive(parentPid)) {
      return true;
    }

    if (!fired) {
      fired = true;
      onExit();
    }

    return false;
  };

  const timer = setInterval(check, interval);

  const stop = (): void => {
    stopped = true;
    clearInterval(timer);
  };

  return { check, stop };
}
