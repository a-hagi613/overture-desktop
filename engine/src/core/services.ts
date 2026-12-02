/**
 * The service seams later packages plug into (`docs/SPEC.md` §21, P2 scope).
 *
 * P2 owns the engine's core loop but not search, preparation, the browser or submit. Each seam below is a small
 * interface with a stub implementation, so the scheduler and the routes are exercised end to end today and
 * packages P3, P4, P8 and P9 replace one stub without touching the loop.
 */

import type { Ats } from "@overture/shared/ats";

/** What one source poll found (`§7.1`, P3). */
export interface SourcePollResult {
  found: number;
  dropped: number;
}

/** Whether a re-checked posting is still live (`§6`, `§8`). */
export type RecheckResult = "alive" | "closed" | "unknown";

/** Search and re-checks (package P3). */
export interface SourceService {
  poll: () => Promise<SourcePollResult>;
  recheck: (jobId: string) => Promise<RecheckResult>;
}

/** What preparation produced for one application (package P4). */
export type PrepareResult = "ready" | "needs_you" | "skipped";

/** Preparation, answering and scoring (package P4). */
export interface PrepService {
  prepare: (applicationId: string) => Promise<PrepareResult>;
  /**
   * Takes the newest stored job that has no application yet, claims it and prepares it (`§7.3`, `§8`). The scheduler
   * calls it after each poll, so a search turns into cards without anything else having to create the application.
   */
  prepareNext: () => Promise<PrepareResult>;
  /**
   * Grades ready cards that still have no score, because their scoring call failed in an earlier pass (`§8` step 6).
   * @returns How many cards received a score.
   */
  scoreUnscored: () => Promise<number>;
}

/** What the executor did with the queue (packages P8, P9). */
export type SubmitResult = "submitted" | "needs_you" | "none";

/** The submit executor (packages P8, P9). */
export interface SubmitService {
  runNext: () => Promise<SubmitResult>;
}

/** Verification-code reading from the user's mailbox (package P13). */
export interface MailService {
  readCode: (since: Date) => Promise<string | null>;
  /**
   * The same wait, keeping whether the message carried a code or a link, so the Workday/SuccessFactors account
   * flow can follow only an allowlisted link (`docs/design/workday-sf-accounts.md` §6).
   */
  readVerification?:
    | ((
        since: Date,
      ) => Promise<{ kind: "code" | "link"; value: string } | null>)
    | undefined;
}

/** Whether the apply browser is running and usable (`§4.1`). */
export interface BrowserService {
  familyReady: (ats: Ats) => boolean;
}

/** Every seam the scheduler uses. */
export interface EngineServices {
  sources: SourceService;
  prep: PrepService;
  submit: SubmitService;
  mail: MailService;
  browser: BrowserService;
}

/**
 * The default stubs, each reporting "nothing yet" so no state machine rule can be bypassed by an empty seam.
 * @returns The stub services.
 */
export function createStubServices(): EngineServices {
  return {
    sources: {
      poll: async () => await Promise.resolve({ found: 0, dropped: 0 }),
      recheck: async () => await Promise.resolve("unknown"),
    },
    prep: {
      prepare: async () => await Promise.resolve("skipped"),
      prepareNext: async () => await Promise.resolve("skipped"),
      scoreUnscored: async () => await Promise.resolve(0),
    },
    submit: {
      runNext: async () => await Promise.resolve("none"),
    },
    mail: {
      readCode: async () => await Promise.resolve(null),
    },
    browser: {
      familyReady: () => false,
    },
  };
}

/**
 * Builds the service set, replacing only the seams a package has implemented.
 * @param overrides The implemented services; omitted ones stay stubs.
 * @returns The complete service set.
 */
export function createServices(
  overrides: Partial<EngineServices> = {},
): EngineServices {
  return { ...createStubServices(), ...overrides };
}
