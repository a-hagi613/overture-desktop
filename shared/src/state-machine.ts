/**
 * The application state machine from `docs/SPEC.md` §6.
 *
 * Every rule below is enforced by `assertTransition`, which the engine calls inside the same SQLite
 * transaction that writes the state change and its `events` row. Nothing else may write `applications.state`.
 */

/** Every application state, in lifecycle order. */
export const APPLICATION_STATES = [
  "discovered",
  "prepping",
  "ready",
  "approved",
  "queued",
  "filling",
  "verifying",
  "submitting",
  "submitted",
  "confirmed",
  "needs_you",
  "rejected",
  "closed",
  "maybe_submitted",
] as const;

export type ApplicationState = (typeof APPLICATION_STATES)[number];

const STATE_SET: ReadonlySet<string> = new Set(APPLICATION_STATES);

/**
 * Whether a value is an application state.
 * @param value A value read from the database or a request body.
 * @returns True for one of `APPLICATION_STATES`.
 */
export function isApplicationState(value: string): value is ApplicationState {
  return STATE_SET.has(value);
}

/** Why an application stopped and asks the user for help (§6). */
export const NEEDS_YOU_REASONS = [
  "captcha",
  "new_question",
  "missing_answer",
  "code_not_found",
  "login_failed",
  "account_exists",
  "diff_mismatch",
  "adapter_error",
  "quota_unavailable",
] as const;

export type NeedsYouReason = (typeof NEEDS_YOU_REASONS)[number];

const NEEDS_YOU_REASON_SET: ReadonlySet<string> = new Set(NEEDS_YOU_REASONS);

/**
 * Whether a value is a `needs_you` reason.
 * @param value A value read from the database or a request body.
 * @returns True for one of `NEEDS_YOU_REASONS`.
 */
export function isNeedsYouReason(value: string): value is NeedsYouReason {
  return NEEDS_YOU_REASON_SET.has(value);
}

/** The states a `needs_you` application may return to: exactly the states that can ask for help. */
export const NEEDS_YOU_RETURN_STATES = [
  "prepping",
  "ready",
  "filling",
  "verifying",
] as const;

export type NeedsYouReturnState = (typeof NEEDS_YOU_RETURN_STATES)[number];

const NEEDS_YOU_RETURN_SET: ReadonlySet<string> = new Set(
  NEEDS_YOU_RETURN_STATES,
);

/** States after which nothing else happens without a new application. */
export const TERMINAL_STATES = ["confirmed", "rejected", "closed"] as const;

/** The pre-submit gates that must all pass before `verifying` may move to `submitting` (§6, §10.4). */
export interface SubmitGuards {
  /** The re-read form matched the approved answers exactly (§10.4). */
  diffEmpty: boolean;
  /** Company and ATS pacing allow a submit now (§10.1). */
  pacingAllowed: boolean;
  /** The server granted a quota claim for this application (§11.2). */
  quotaClaimed: boolean;
}

/** Everything a transition needs beyond its two states. */
export interface TransitionContext {
  /** The hash of the answers the user saw on the card; required for `ready → approved`. */
  answersHash?: string;
  /** Why the application asks the user for help; required when entering `needs_you`. */
  needsYouReason?: NeedsYouReason;
  /** The state recorded when the application entered `needs_you`; required when leaving it. */
  priorState?: ApplicationState;
  /** The pre-submit gates; required for `verifying → submitting`, and every gate must be true. */
  submitGuards?: SubmitGuards;
}

const TRANSITIONS = {
  discovered: ["prepping", "closed"],
  prepping: ["ready", "needs_you", "closed"],
  ready: ["approved", "rejected", "needs_you", "closed"],
  approved: ["queued", "closed"],
  queued: ["filling", "closed"],
  filling: ["verifying", "needs_you", "closed"],
  verifying: ["submitting", "needs_you", "closed"],
  submitting: ["submitted", "maybe_submitted"],
  submitted: ["confirmed"],
  confirmed: [],
  needs_you: ["rejected", "closed"],
  rejected: [],
  closed: [],
  maybe_submitted: ["confirmed", "rejected"],
} as const satisfies Record<ApplicationState, readonly ApplicationState[]>;

const BASE_TRANSITIONS: Readonly<
  Record<ApplicationState, readonly ApplicationState[]>
> = TRANSITIONS;

/**
 * The states reachable from one state, ignoring context. `needs_you` lists only the unconditional exits;
 * its return to the prior state is checked by `canTransition`.
 * @param from The current state.
 * @returns The candidate next states.
 */
export function nextStates(
  from: ApplicationState,
): readonly ApplicationState[] {
  return BASE_TRANSITIONS[from];
}

function hasHash(context: TransitionContext): boolean {
  const hash = context.answersHash;

  return hash !== undefined && hash.trim().length > 0;
}

function submitGatesOpen(context: TransitionContext): boolean {
  const guards = context.submitGuards;

  if (guards === undefined) {
    return false;
  }

  return guards.diffEmpty && guards.pacingAllowed && guards.quotaClaimed;
}

function canEnterNeedsYou(reason: NeedsYouReason | undefined): boolean {
  return reason !== undefined && isNeedsYouReason(reason);
}

function canLeaveNeedsYou(
  to: ApplicationState,
  priorState: ApplicationState | undefined,
): boolean {
  if (priorState === undefined) {
    return false;
  }

  if (to === priorState) {
    return NEEDS_YOU_RETURN_SET.has(priorState);
  }

  return to === "rejected" || to === "closed";
}

/**
 * Whether one transition is allowed by §6.
 * @param from The current state.
 * @param to The requested next state.
 * @param context The extra evidence the rule needs (hash, reason, prior state, submit gates).
 * @returns True when the transition is allowed.
 */
export function canTransition(
  from: ApplicationState,
  to: ApplicationState,
  context: TransitionContext = {},
): boolean {
  if (from === to) {
    return false;
  }

  if (from === "needs_you") {
    if (!canLeaveNeedsYou(to, context.priorState)) {
      return false;
    }
  } else if (!BASE_TRANSITIONS[from].includes(to)) {
    return false;
  }

  if (to === "approved") {
    return from === "ready" && hasHash(context);
  }

  if (to === "needs_you") {
    return canEnterNeedsYou(context.needsYouReason);
  }

  if (to === "submitting") {
    return from === "verifying" && submitGatesOpen(context);
  }

  return true;
}

/** A refused transition, carrying both states so the caller's log line is useful without answer values. */
export class TransitionError extends Error {
  readonly from: ApplicationState;

  readonly to: ApplicationState;

  constructor(from: ApplicationState, to: ApplicationState, reason: string) {
    super(`application transition ${from} -> ${to} refused: ${reason}`);
    this.name = "TransitionError";
    this.from = from;
    this.to = to;
  }
}

function refusalReason(from: ApplicationState, to: ApplicationState) {
  if (from === to) {
    return "the application is already in that state";
  }

  if (from === "needs_you" && to !== "rejected" && to !== "closed") {
    return "resolving needs_you requires the prior state, and only returns to a state that asked for help";
  }

  if (from === "ready" && to === "approved") {
    return "approval requires the answers hash shown on the card";
  }

  if (to === "needs_you") {
    return "entering needs_you requires one of the known reasons";
  }

  if (from === "verifying" && to === "submitting") {
    return "submitting requires an empty pre-submit diff, allowed pacing and a quota claim";
  }

  if (from === "maybe_submitted") {
    return "a maybe_submitted application is never retried; only a confirmation check or the user resolves it";
  }

  return `§6 does not allow ${from} -> ${to}`;
}

/**
 * Applies one transition or throws, so the caller never writes an illegal state to the database.
 * @param from The current state.
 * @param to The requested next state.
 * @param context The extra evidence the rule needs.
 * @throws {TransitionError} When §6 refuses the transition.
 */
export function assertTransition(
  from: ApplicationState,
  to: ApplicationState,
  context: TransitionContext = {},
): void {
  if (!canTransition(from, to, context)) {
    throw new TransitionError(from, to, refusalReason(from, to));
  }
}

/** The most fill attempts one application may make before the user is asked (`§6`, max 3). */
export const MAX_ATTEMPTS = 3;

/** What the engine does with an interrupted application when it starts. */
export interface StartupRecovery {
  /** The state to write. */
  state: ApplicationState;
  /** The attempt counter to write. */
  attempt: number;
  /** The reason to record when the state becomes `needs_you`. */
  needsYouReason: NeedsYouReason | null;
  /** A short label for the recovery log. */
  action: "requeue" | "mark_maybe_submitted" | "unchanged";
}

/**
 * Recovers an application interrupted by a crash or power loss (§6).
 *
 * `filling` and `verifying` go back to `queued` with the attempt counter incremented, up to three attempts,
 * then ask the user (`needs_you(adapter_error)`). `submitting` becomes `maybe_submitted` and is never
 * retried automatically: it is unresolved until a confirmation check or the user settles it.
 * @param state The state stored when the engine stopped.
 * @param attempt The attempt counter stored with it.
 * @returns The state, attempt counter and reason to write.
 */
export function recoverOnStartup(
  state: ApplicationState,
  attempt: number,
): StartupRecovery {
  if (state === "filling" || state === "verifying") {
    const nextAttempt = attempt + 1;

    if (attempt >= MAX_ATTEMPTS) {
      return {
        state: "needs_you",
        attempt: nextAttempt,
        needsYouReason: "adapter_error",
        action: "requeue",
      };
    }

    return {
      state: "queued",
      attempt: nextAttempt,
      needsYouReason: null,
      action: "requeue",
    };
  }

  if (state === "submitting") {
    return {
      state: "maybe_submitted",
      attempt,
      needsYouReason: null,
      action: "mark_maybe_submitted",
    };
  }

  return { state, attempt, needsYouReason: null, action: "unchanged" };
}
