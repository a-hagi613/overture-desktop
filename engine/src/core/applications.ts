/**
 * The application state machine and its atomic event log (`docs/SPEC.md` §6, §15, §17).
 *
 * Every state change goes through this service. One SQLite transaction updates `applications` and inserts the
 * matching `events` row, so a crash can never leave a state without its history. The service refuses illegal
 * transitions with the shared `assertTransition`, checks the approve hash against the answers actually stored,
 * and implements the startup recovery rules for interrupted fills and submits.
 */

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import type {
  ApplicationDetail,
  ApplicationFlag,
  ApplicationSummary,
  TimelineEvent,
} from "@overture/shared/api";
import {
  ApplicationFlagSchema,
  ApplicationStateSchema,
} from "@overture/shared/api";
import {
  applications,
  companies,
  events,
  jobs,
} from "@overture/shared/db/desktop-schema";
import { isAts } from "@overture/shared/ats";
import {
  assertTransition,
  canTransition,
  isApplicationState,
  recoverOnStartup,
} from "@overture/shared/state-machine";
import type {
  ApplicationState,
  TransitionContext,
} from "@overture/shared/state-machine";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import { patchAnswers, readAnswers, readDocuments } from "./answers.ts";
import type { AnswerEdit } from "./answers.ts";
import { hashAnswers } from "./answers-hash.ts";
import type { Clock } from "./clock.ts";
import type { EventBus } from "./event-bus.ts";

export { hashAnswers } from "./answers-hash.ts";

/** The most fill attempts one application may make before the user is asked (`§6`, max 3). */
export { MAX_ATTEMPTS as APPLICATION_MAX_ATTEMPTS } from "@overture/shared/state-machine";

/** A refused or impossible application operation, carrying the HTTP status the route answers with. */
export class ApplicationError extends Error {
  readonly status: number;

  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApplicationError";
    this.status = status;
    this.code = code;
  }
}

/** The collaborators the application service needs. */
export interface ApplicationDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
  bus?: EventBus;
}

/** One state transition request for the scheduler and the routes. */
export interface TransitionRequest {
  to: ApplicationState;
  context?: TransitionContext;
  summary?: string;
  at?: string;
}

/** The outcome of startup recovery for one interrupted application. */
export interface RecoveredApplication {
  id: string;
  from: ApplicationState;
  to: ApplicationState;
  action: string;
}

const EventDataSchema = z.object({
  from: ApplicationStateSchema,
  to: ApplicationStateSchema,
  summary: z.string().optional(),
  reason: z.string().optional(),
  priorState: ApplicationStateSchema.optional(),
  action: z.string().optional(),
});

type EventData = z.infer<typeof EventDataSchema>;

function applicationState(value: string): ApplicationState {
  if (!isApplicationState(value)) {
    throw new ApplicationError(
      500,
      "bad_state",
      `unknown stored state ${value}`,
    );
  }

  return value;
}

function parseEventData(data: string): EventData | null {
  let parsed: z.output<typeof EventDataSchema>;

  try {
    parsed = EventDataSchema.parse(JSON.parse(data));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return null;
    }

    throw error;
  }

  return parsed;
}

/**
 * The read/write surface the routes and the scheduler share.
 */
export interface ApplicationService {
  list: (state?: ApplicationState) => ApplicationSummary[];
  detail: (id: string) => ApplicationDetail;
  hashAnswers: (id: string) => string;
  approve: (id: string, answersHash: string) => ApplicationDetail;
  reject: (id: string, reason?: string) => ApplicationDetail;
  patchAnswers: (id: string, edits: readonly AnswerEdit[]) => ApplicationDetail;
  resolveNeedsYou: (
    id: string,
    resolution: "resumed" | "rejected" | "closed",
  ) => ApplicationDetail;
  transition: (id: string, request: TransitionRequest) => ApplicationDetail;
  recoverInterrupted: () => RecoveredApplication[];
}

function selectRow(dependencies: ApplicationDependencies, id: string) {
  const row = dependencies.database.db
    .select()
    .from(applications)
    .where(eq(applications.id, id))
    .get();

  if (row === undefined) {
    throw new ApplicationError(404, "not_found", `no application ${id}`);
  }

  return row;
}

/**
 * The columns a summary needs, read in one join.
 *
 * The old `summaryOf` fetched the job and then the company for every row, so a 100-card board cost 200 extra
 * queries. One join keeps the payload and the order identical and makes the list route's cost flat.
 */
const summarySelection = {
  id: applications.id,
  jobId: applications.jobId,
  state: applications.state,
  score: applications.score,
  needsYouReason: applications.needsYouReason,
  stateChangedAt: applications.stateChangedAt,
  submittedAt: applications.submittedAt,
  approvedHash: applications.approvedHash,
  title: jobs.title,
  place: jobs.place,
  ats: jobs.ats,
  tenant: jobs.tenant,
  applyUrl: jobs.applyUrl,
  company: companies.name,
};

interface SummaryRow {
  id: string;
  jobId: string;
  state: string;
  score: number | null;
  needsYouReason: string | null;
  stateChangedAt: string;
  submittedAt: string | null;
  approvedHash: string | null;
  title: string;
  place: string | null;
  ats: string;
  tenant: string;
  applyUrl: string;
  company: string | null;
}

function summaryQuery(dependencies: ApplicationDependencies) {
  return dependencies.database.db
    .select(summarySelection)
    .from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId))
    .leftJoin(companies, eq(companies.id, jobs.companyId));
}

function summaryOf(row: SummaryRow): ApplicationSummary {
  if (!isAts(row.ats)) {
    throw new ApplicationError(
      500,
      "unsupported_ats",
      `job ${row.jobId} has an unsupported ATS ${row.ats}`,
    );
  }

  const state = applicationState(row.state);

  const reason =
    row.needsYouReason === null ? null : needsYouReason(row.needsYouReason);

  return {
    id: row.id,
    jobId: row.jobId,
    company: row.company ?? row.tenant,
    title: row.title,
    place: row.place,
    ats: row.ats,
    state,
    score: row.score,
    needsYouReason: reason,
    stateChangedAt: row.stateChangedAt,
    submittedAt: row.submittedAt,
  };
}

function summaryRowById(
  dependencies: ApplicationDependencies,
  id: string,
): SummaryRow {
  const row = summaryQuery(dependencies).where(eq(applications.id, id)).get();

  if (row === undefined) {
    throw new ApplicationError(404, "not_found", `no application ${id}`);
  }

  return row;
}

function needsYouReason(value: string): ApplicationSummary["needsYouReason"] {
  const parsed = z
    .enum([
      "captcha",
      "new_question",
      "missing_answer",
      "code_not_found",
      "login_failed",
      "account_exists",
      "diff_mismatch",
      "adapter_error",
      "quota_unavailable",
    ])
    .safeParse(value);

  return parsed.success ? parsed.data : null;
}

interface TimelineAndFlags {
  timeline: TimelineEvent[];
  flags: ApplicationFlag[];
}

/**
 * Reads one application's timeline and prep flags in a single scan.
 *
 * The timeline used to read every event and the flags read the latest `prep.card` in a second query; both come
 * from the same ordered rows, so the detail route does one query instead of two. `prep.card` carries the card's
 * knockout flags for this application; it is not a step the user took.
 * @param dependencies The database.
 * @param applicationId The application.
 * @returns The timeline without `prep.card` rows, and the latest prep flags.
 */
function timelineAndFlags(
  dependencies: ApplicationDependencies,
  applicationId: string,
): TimelineAndFlags {
  const rows = dependencies.database.db
    .select()
    .from(events)
    .where(eq(events.applicationId, applicationId))
    .orderBy(asc(events.id))
    .all();

  const timeline: TimelineEvent[] = [];
  let flags: ApplicationFlag[] = [];

  for (const row of rows) {
    if (row.kind === "prep.card") {
      flags = parsePrepFlags(row.data);
      continue;
    }

    if (row.kind === "prep.score") {
      // The score's sub-scores are read by the Matches table, not a step the person took.
      continue;
    }

    timeline.push({
      id: String(row.id),
      at: row.at,
      kind: row.kind,
      summary: parseEventData(row.data)?.summary ?? null,
    });
  }

  return { timeline, flags };
}

function detailOf(
  dependencies: ApplicationDependencies,
  row: SummaryRow,
): ApplicationDetail {
  const summary = summaryOf(row);

  const { timeline: timelineRows, flags } = timelineAndFlags(
    dependencies,
    row.id,
  );

  return {
    ...summary,
    applyUrl: row.applyUrl,
    approvedHash: row.approvedHash,
    answers: readAnswers(dependencies, row.id),
    documents: readDocuments(dependencies, row.id),
    timeline: timelineRows,
    flags,
  };
}

const PrepCardEventSchema = z.object({
  flags: z.array(ApplicationFlagSchema).optional(),
});

/**
 * Reads the knockout flags a `prep.card` event recorded.
 * @param data The event's JSON data.
 * @returns The flags, or an empty list when prep recorded none.
 */
function parsePrepFlags(data: string): ApplicationFlag[] {
  try {
    return PrepCardEventSchema.parse(JSON.parse(data)).flags ?? [];
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return [];
    }

    throw error;
  }
}

function recordEvent(
  dependencies: ApplicationDependencies,
  applicationId: string,
  at: string,
  kind: string,
  data: EventData,
): void {
  dependencies.database.db
    .insert(events)
    .values({
      applicationId,
      at,
      kind,
      data: JSON.stringify(data),
    })
    .run();
}

function publishState(
  dependencies: ApplicationDependencies,
  applicationId: string,
  from: ApplicationState,
  to: ApplicationState,
  at: string,
): void {
  dependencies.bus?.publish({
    type: "application.state",
    applicationId,
    from,
    to,
    at,
  });
}

function notifyNeedsYou(
  dependencies: ApplicationDependencies,
  applicationId: string,
  reason: TransitionContext["needsYouReason"],
  at: string,
): void {
  if (reason === undefined) {
    return;
  }

  dependencies.bus?.publish({
    type: "needs_you",
    applicationId,
    reason,
    at,
  });
}

function priorStateOf(
  dependencies: ApplicationDependencies,
  applicationId: string,
): ApplicationState | null {
  const rows = dependencies.database.db
    .select()
    .from(events)
    .where(
      and(
        eq(events.applicationId, applicationId),
        inArray(events.kind, ["state", "recovery"]),
      ),
    )
    .orderBy(asc(events.id))
    .all();

  let found: ApplicationState | null = null;

  for (const row of rows) {
    const data = parseEventData(row.data);

    if (data === null) {
      continue;
    }

    if (data.to === "needs_you" && data.priorState !== undefined) {
      found = data.priorState;
    }
  }

  return found;
}

function transitionWith(
  dependencies: ApplicationDependencies,
  id: string,
  request: TransitionRequest & { kind: string },
): ApplicationDetail {
  const row = selectRow(dependencies, id);
  const from = applicationState(row.state);
  const at = request.at ?? dependencies.clock.now().toISOString();
  const context = request.context ?? {};

  assertTransition(from, request.to, context);

  const reasonForState =
    request.to === "needs_you" ? (context.needsYouReason ?? null) : null;

  const priorState = request.to === "needs_you" ? from : context.priorState;

  dependencies.database.sqlite.transaction(() => {
    const changes: Partial<typeof applications.$inferInsert> = {
      state: request.to,
      stateChangedAt: at,
      needsYouReason: reasonForState,
    };

    if (request.to === "approved") {
      changes.approvedAt = at;
      changes.approvedHash = context.answersHash ?? null;
    }

    if (request.to === "submitted") {
      changes.submittedAt = at;
    }

    dependencies.database.db
      .update(applications)
      .set(changes)
      .where(eq(applications.id, id))
      .run();

    const data: EventData = {
      from,
      to: request.to,
      summary: request.summary ?? `${from} -> ${request.to}`,
    };

    if (context.needsYouReason !== undefined) {
      data.reason = context.needsYouReason;
    }

    if (priorState !== undefined && request.to === "needs_you") {
      data.priorState = priorState;
    }

    recordEvent(dependencies, id, at, request.kind, data);
  })();

  publishState(dependencies, id, from, request.to, at);

  if (request.to === "needs_you") {
    notifyNeedsYou(dependencies, id, context.needsYouReason, at);
  }

  return detailOf(dependencies, summaryRowById(dependencies, id));
}

/**
 * Builds the application service.
 * @param dependencies The database, vault, clock and optional event bus.
 * @returns The service.
 */
export function createApplicationService(
  dependencies: ApplicationDependencies,
): ApplicationService {
  const service: ApplicationService = {
    list: (state) => {
      const filtered =
        state === undefined
          ? summaryQuery(dependencies)
          : summaryQuery(dependencies).where(eq(applications.state, state));

      const ordered =
        state === "ready"
          ? filtered.orderBy(
              desc(applications.score),
              desc(applications.stateChangedAt),
            )
          : filtered.orderBy(desc(applications.stateChangedAt));

      return ordered.all().map((row) => summaryOf(row));
    },

    detail: (id) => detailOf(dependencies, summaryRowById(dependencies, id)),

    hashAnswers: (id) => hashAnswers(readAnswers(dependencies, id)),

    approve: (id, answersHash) => {
      const row = selectRow(dependencies, id);
      const answers = readAnswers(dependencies, id);
      const current = hashAnswers(answers);

      if (answersHash !== current) {
        throw new ApplicationError(
          409,
          "stale_hash",
          "the answers changed since the card was shown; refresh before approving",
        );
      }

      // §8 step 4, §9: a required field the engine could not answer without guessing is shown empty and blocks
      // Approve until the person fills it. The card disables the button; this refuses a request that skips it.
      if (
        answers.some(
          (answer) => answer.required === true && answer.value.trim() === "",
        )
      ) {
        throw new ApplicationError(
          409,
          "required_answer_missing",
          "a required field is still empty; fill it before approving",
        );
      }

      return transitionWith(dependencies, id, {
        to: "approved",
        kind: "state",
        context: { answersHash: current },
        summary: `${applicationState(row.state)} -> approved`,
      });
    },

    reject: (id, reason) => {
      const row = selectRow(dependencies, id);
      const from = applicationState(row.state);
      const trimmed = reason?.trim() ?? "";

      const priorState =
        from === "needs_you" ? priorStateOf(dependencies, id) : null;

      return transitionWith(dependencies, id, {
        to: "rejected",
        kind: "state",
        context: priorState === null ? {} : { priorState },
        summary:
          trimmed === ""
            ? `${from} -> rejected`
            : `${from} -> rejected: ${trimmed.slice(0, 180)}`,
      });
    },

    patchAnswers: (id, edits) => {
      selectRow(dependencies, id);
      patchAnswers(dependencies, id, edits);

      return detailOf(dependencies, summaryRowById(dependencies, id));
    },

    resolveNeedsYou: (id, resolution) => {
      const row = selectRow(dependencies, id);
      const from = applicationState(row.state);

      if (from !== "needs_you") {
        throw new ApplicationError(
          409,
          "not_needs_you",
          `application ${id} is in ${from}, not needs_you`,
        );
      }

      const priorState = priorStateOf(dependencies, id);

      if (resolution === "resumed") {
        if (priorState === null) {
          throw new ApplicationError(
            409,
            "no_prior_state",
            "the needs_you entry has no recorded prior state",
          );
        }

        if (!canTransition("needs_you", priorState, { priorState })) {
          throw new ApplicationError(
            409,
            "cannot_resume",
            `needs_you cannot return to ${priorState}`,
          );
        }

        return transitionWith(dependencies, id, {
          to: priorState,
          kind: "state",
          context: { priorState },
          summary: `needs_you -> ${priorState} (resolved)`,
        });
      }

      return transitionWith(dependencies, id, {
        to: resolution,
        kind: "state",
        context: priorState === null ? {} : { priorState },
        summary: `needs_you -> ${resolution} (resolved)`,
      });
    },

    transition: (id, request) =>
      transitionWith(dependencies, id, { ...request, kind: "state" }),

    recoverInterrupted: () => {
      const interrupted = dependencies.database.db
        .select()
        .from(applications)
        .where(
          inArray(applications.state, ["filling", "verifying", "submitting"]),
        )
        .all();

      const recovered: RecoveredApplication[] = [];

      for (const row of interrupted) {
        const from = applicationState(row.state);
        const recovery = recoverOnStartup(from, row.attempt);
        const at = dependencies.clock.now().toISOString();

        dependencies.database.sqlite.transaction(() => {
          dependencies.database.db
            .update(applications)
            .set({
              state: recovery.state,
              attempt: recovery.attempt,
              needsYouReason: recovery.needsYouReason,
              stateChangedAt: at,
            })
            .where(eq(applications.id, row.id))
            .run();

          const data: EventData = {
            from,
            to: recovery.state,
            action: recovery.action,
            summary: `recovered ${from} -> ${recovery.state}`,
          };

          if (recovery.needsYouReason !== null) {
            data.reason = recovery.needsYouReason;
          }

          if (recovery.state === "needs_you") {
            data.priorState = from;
          }

          recordEvent(dependencies, row.id, at, "recovery", data);
        })();

        publishState(dependencies, row.id, from, recovery.state, at);

        recovered.push({
          id: row.id,
          from,
          to: recovery.state,
          action: recovery.action,
        });
      }

      return recovered;
    },
  };

  return service;
}
