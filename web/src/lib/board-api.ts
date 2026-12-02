/**
 * Engine-backed Board adapter for the copied Overture Tracker (`docs/SPEC.md` §9).
 *
 * The engine has no board or stage route: every card is an application, its column is derived from its state, and
 * the only user move the engine accepts is rejecting a card (Skip / Archive). File-as-sent, receipts, screenshots
 * and mail are fields the desktop does not hold yet, so those panels show their own empty state.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
} from "@overture/shared";
import type {
  ApplicationDetail as EngineDetail,
  ApplicationSummary,
} from "@overture/shared";

import type { EngineClient } from "./engine-client.ts";
import { engineClient } from "./engine.ts";
import { rejectApplication } from "./p7-api.ts";

/** Overture's Board stages, kept identical so the copied columns and menus read the same values. */
export const STAGE_KEYS = [
  "queued",
  "ready",
  "applied",
  "screening",
  "interviewing",
  "offer",
  "closed",
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

const salarySchema = z.object({
  currency: z.string().nullable(),
  maxMinor: z.number().nullable(),
  minMinor: z.number(),
  period: z.string().nullable(),
});

const noteSchema = z.object({
  label: z.string(),
  tone: z.string(),
});

export const boardCardSchema = z.object({
  ageDays: z.number(),
  company: z.string(),
  id: z.string(),
  location: z.string().nullable(),
  logoUrl: z.string().nullable().optional(),
  needsYou: z.boolean(),
  note: noteSchema.nullable(),
  position: z.number().nullable(),
  salary: salarySchema.nullable(),
  score: z.number().nullable(),
  sendsAt: z.string().nullable(),
  sentAt: z.number().nullable(),
  stage: z.enum(STAGE_KEYS).nullable(),
  stageLocked: z.boolean(),
  status: z.string(),
  strong: z.boolean(),
  title: z.string(),
  updatedAt: z.number(),
});

export type BoardCard = z.infer<typeof boardCardSchema>;

const boardResponseSchema = z.object({
  columns: z.array(
    z.object({
      cards: z.array(boardCardSchema),
      stage: z.enum(STAGE_KEYS),
    }),
  ),
  hidden: z.array(boardCardSchema).default([]),
  total: z.number(),
  updatedAt: z.number(),
});

export type BoardResponse = z.infer<typeof boardResponseSchema>;

const timelineEventSchema = z.object({
  applicationId: z.string(),
  at: z.number(),
  attemptId: z.string().nullable(),
  detail: z.string().nullable(),
  fromValue: z.string().nullable(),
  id: z.string(),
  kind: z.enum(["status", "stage", "email", "checkin", "note"]),
  reason: z.string().nullable(),
  source: z.enum(["system", "user", "email", "checkin", "admin"]),
  toValue: z.string().nullable(),
  userId: z.string(),
});

const answerSchema = z.object({
  answer: z.string().nullable(),
  fact_key: z.string().nullable(),
  fact_revision: z.number().nullable(),
  kind: z.string(),
  label: z.string(),
  question_id: z.string(),
  resume_line_ids: z.array(z.string()),
});

const coverLetterLineSchema = z.object({
  resume_line_ids: z.array(z.string()),
  sentence: z.string(),
});

const mailMessageSchema = z.object({
  at: z.number(),
  classification: z.string().nullable(),
  direction: z.enum(["in", "out"]),
  from: z.string(),
  id: z.string(),
  snippet: z.string(),
  subject: z.string(),
});

const mailThreadSchema = z.object({
  id: z.string(),
  lastMessageAt: z.number(),
  messages: z.array(mailMessageSchema),
  subject: z.string(),
});

const TRACE_SOURCES = ["fact", "resume", "typed", "none"] as const;

const traceRowSchema = z.object({
  factKey: z.string().nullable(),
  factRevision: z.number().nullable(),
  label: z.string().nullable(),
  resumeLines: z.array(z.object({ id: z.string(), text: z.string() })),
  source: z.enum(TRACE_SOURCES),
  text: z.string(),
});

const dossierSchema = z.object({
  didNotHappen: z.array(z.enum(["file_not_changed", "nothing_invented"])),
  factsTrace: z.object({
    answers: z.array(traceRowSchema),
    letter: z.array(traceRowSchema),
  }),
  file: z
    .object({
      bytes: z.number(),
      filename: z.string(),
      sentUnchanged: z.boolean(),
      sha256: z.string(),
    })
    .nullable(),
  sentVia: z.object({
    confirmedBy: z.enum(["page", "email"]),
    provider: z.string(),
    submittedAt: z.number(),
  }),
});

export const applicationDetailSchema = z.object({
  ageDays: z.number(),
  application: z.object({
    closedReason: z.string().nullable(),
    createdAt: z.number(),
    id: z.string(),
    sentAt: z.number().nullable(),
    statusReason: z.string().nullable(),
    stage: z.enum(STAGE_KEYS).nullable(),
    stageLocked: z.boolean(),
    status: z.string(),
    updatedAt: z.number(),
  }),
  company: z.string(),
  companyLogoUrl: z.string().nullable().optional(),
  dossier: dossierSchema.nullable(),
  mail: z.array(mailThreadSchema),
  match: z
    .object({
      reason: z.string().nullable(),
      score: z.number().nullable(),
      strong: z.boolean(),
    })
    .nullable(),
  note: noteSchema.nullable(),
  posting: z.object({
    applyUrl: z.string().nullable(),
    ats: z.string().nullable(),
    id: z.string(),
    location: z.string().nullable(),
    salaryCurrency: z.string().nullable(),
    salaryMaxMinor: z.number().nullable(),
    salaryMinMinor: z.number().nullable(),
    salaryPeriod: z.string().nullable(),
    title: z.string(),
    url: z.string(),
  }),
  receipt: z
    .object({ confirmedAt: z.number(), messageId: z.string() })
    .nullable()
    .default(null),
  screenshots: z
    .array(
      z.object({
        at: z.number(),
        attemptId: z.string(),
        bytes: z.number().nullable(),
        key: z.string(),
        phase: z.enum(["before_submit", "after_submit"]),
        url: z.string(),
      }),
    )
    .default([]),
  timeZone: z.string(),
  snapshot: z
    .object({
      answers: z.array(answerSchema),
      confirmedBy: z.string(),
      consentVersion: z.string(),
      costMicros: z.number(),
      coverLetter: z.array(coverLetterLineSchema).nullable(),
      provider: z.string(),
      resume: z
        .object({ bytes: z.number(), filename: z.string(), sha256: z.string() })
        .nullable(),
      resumeLines: z.array(z.object({ id: z.string(), text: z.string() })),
      resumeSha256: z.string(),
      submittedAt: z.number(),
    })
    .nullable(),
  timeline: z.array(timelineEventSchema),
  workplace: z.enum(["remote", "hybrid", "onsite"]).nullable().default(null),
});

export type ApplicationDetail = z.infer<typeof applicationDetailSchema>;

export type TimelineEvent = z.infer<typeof timelineEventSchema>;

export type SnapshotAnswer = z.infer<typeof answerSchema>;

/** Overture's "strong fit" threshold; the engine stores the total score only on the detail contract. */
const STRONG_SCORE = 80;

const DAY_MS = 86_400_000;

/**
 * @param iso An engine timestamp, or null.
 * @returns Milliseconds since the epoch, or null.
 */
function epochOf(iso: string | null): number | null {
  return iso === null ? null : Date.parse(iso);
}

/**
 * The Board column an application state belongs to (`docs/SPEC.md` §6, §9).
 * @param state The engine state.
 * @returns Overture's stage, or null for states the board does not show.
 */
export function stageForState(state: string): StageKey | null {
  switch (state) {
    case "ready": {
      return "ready";
    }

    case "approved":
    case "queued":
    case "needs_you":
    case "maybe_submitted": {
      return "queued";
    }

    case "filling":
    case "verifying":
    case "submitting":
    case "submitted":
    case "confirmed": {
      return "applied";
    }

    case "rejected":
    case "closed": {
      return "closed";
    }

    default: {
      return null;
    }
  }
}

/**
 * Overture's card status words for an engine state, so the copied badges render without a new vocabulary.
 * @param state The engine state.
 * @returns The Overture status string.
 */
export function statusForState(state: string): string {
  switch (state) {
    case "ready": {
      return "ready";
    }

    case "approved":
    case "queued": {
      return "approved";
    }

    case "filling":
    case "verifying":
    case "submitting": {
      return "sending";
    }

    case "submitted":
    case "confirmed": {
      return "sent";
    }

    case "needs_you":
    case "maybe_submitted": {
      return "needs_review";
    }

    case "rejected": {
      return "skipped";
    }

    case "closed": {
      return "withdrawn";
    }

    default: {
      return "preparing";
    }
  }
}

/**
 * @param iso The state-change time.
 * @param now The current time, for a stable test clock.
 * @returns Whole days since the change, never negative.
 */
function ageDaysOf(iso: string, now: number): number {
  const changed = Date.parse(iso);

  return Number.isNaN(changed)
    ? 0
    : Math.max(0, Math.floor((now - changed) / DAY_MS));
}

/**
 * Builds one Board card from an engine application summary.
 * @param summary The list row.
 * @param now The current time, for the card's age.
 * @returns The card the copied Tracker renders.
 */
export function boardCardOf(
  summary: ApplicationSummary,
  now = Date.now(),
): BoardCard {
  const { score } = summary;

  return {
    ageDays: ageDaysOf(summary.stateChangedAt, now),
    company: summary.company,
    id: summary.id,
    location: summary.place,
    needsYou:
      summary.state === "needs_you" || summary.state === "maybe_submitted",
    note: null,
    position: null,
    salary: null,
    score,
    sendsAt: null,
    sentAt: epochOf(summary.submittedAt),
    stage: stageForState(summary.state),
    stageLocked: summary.state !== "ready",
    status: statusForState(summary.state),
    strong: score !== null && score >= STRONG_SCORE,
    title: summary.title,
    updatedAt: epochOf(summary.stateChangedAt) ?? now,
  };
}

/**
 * Builds the whole Board from the engine's application list.
 * @param summaries Every application the engine lists.
 * @param now The current time.
 * @returns Columns for every Overture stage, with no hidden cards.
 */
export function boardOf(
  summaries: readonly ApplicationSummary[],
  now = Date.now(),
): BoardResponse {
  const cards: BoardCard[] = [];

  for (const summary of summaries) {
    const card = boardCardOf(summary, now);

    if (card.stage !== null) {
      cards.push(card);
    }
  }

  /**
   * `columns` and `hidden` are the only two places Overture reads cards from; every visible card lives in exactly
   * one column so a card is never drawn twice.
   */
  return boardResponseSchema.parse({
    columns: STAGE_KEYS.map((stage) => ({
      cards: cards.filter((card) => card.stage === stage),
      stage,
    })),
    hidden: [],
    total: cards.length,
    updatedAt: now,
  });
}

/**
 * @param detail The engine's detail.
 * @param now The current time.
 * @returns The Board sheet's detail, with honest nulls where the desktop holds no data.
 */
/**
 * @param kind The engine's event kind.
 * @returns One of the timeline kinds the copied Board knows.
 */
function timelineKindOf(kind: string) {
  if (
    kind === "email" ||
    kind === "note" ||
    kind === "checkin" ||
    kind === "stage"
  ) {
    return kind;
  }

  return "status";
}

export function applicationDetailOf(
  detail: EngineDetail,
  now = Date.now(),
): ApplicationDetail {
  const { score } = detail;

  const snapshot =
    detail.submittedAt === null
      ? null
      : {
          answers: detail.answers.map((answer) => ({
            answer: answer.value === "" ? null : answer.value,
            fact_key: answer.source === "fact" ? answer.fieldId : null,
            fact_revision: null,
            kind: answer.fieldType ?? "text",
            label: answer.label,
            question_id: answer.fieldId,
            resume_line_ids: [],
          })),
          confirmedBy: "",
          consentVersion: "",
          costMicros: 0,
          coverLetter: null,
          provider: "",
          resume: null,
          resumeLines: [],
          resumeSha256: "",
          submittedAt: epochOf(detail.submittedAt) ?? now,
        };

  return applicationDetailSchema.parse({
    ageDays: ageDaysOf(detail.stateChangedAt, now),
    application: {
      closedReason: null,
      createdAt: epochOf(detail.stateChangedAt) ?? now,
      id: detail.id,
      sentAt: epochOf(detail.submittedAt),
      statusReason: detail.needsYouReason,
      stage: stageForState(detail.state),
      stageLocked: detail.state !== "ready",
      status: statusForState(detail.state),
      updatedAt: epochOf(detail.stateChangedAt) ?? now,
    },
    company: detail.company,
    dossier: null,
    mail: [],
    match:
      score === null
        ? null
        : { reason: null, score, strong: score >= STRONG_SCORE },
    note: null,
    posting: {
      applyUrl: detail.applyUrl,
      ats: detail.ats,
      id: detail.jobId,
      location: detail.place,
      salaryCurrency: null,
      salaryMaxMinor: null,
      salaryMinMinor: null,
      salaryPeriod: null,
      title: detail.title,
      url: detail.applyUrl,
    },
    receipt: null,
    screenshots: [],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    snapshot,
    timeline: detail.timeline.map((event) => ({
      applicationId: detail.id,
      at: epochOf(event.at) ?? now,
      attemptId: null,
      detail: event.summary,
      fromValue: null,
      id: event.id,
      kind: timelineKindOf(event.kind),
      reason: null,
      source: "system",
      toValue: null,
      userId: "",
    })),
    workplace: null,
  });
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The Board.
 */
export async function fetchBoardWith(
  client: EngineClient,
): Promise<BoardResponse> {
  const summaries = await client.request(
    "GET",
    "/api/v1/applications",
    z.array(ApplicationSummarySchema),
  );

  return boardOf(summaries);
}

/**
 * @param id The application id.
 * @param client The engine client, injectable for tests.
 * @returns One application's full detail for the Board sheet.
 */
export async function fetchApplicationWith(
  id: string,
  client: EngineClient,
): Promise<ApplicationDetail> {
  const detail = await client.request(
    "GET",
    `/api/v1/applications/${encodeURIComponent(id)}`,
    ApplicationDetailSchema,
  );

  return applicationDetailOf(detail);
}

/** @returns The Board. */
export async function fetchBoard(): Promise<BoardResponse> {
  return fetchBoardWith(engineClient());
}

/**
 * @param id The application id.
 * @returns One application's full detail for the Board sheet.
 */
export async function fetchApplication(id: string): Promise<ApplicationDetail> {
  return fetchApplicationWith(id, engineClient());
}

/**
 * The only user move the engine has is closing a card: SPEC §6 makes ready → rejected the user's Skip. The engine
 * exposes no move or undo route, so other stage drops fail loudly instead of pretending a move happened.
 * @param input The card and the stage it was dropped on.
 * @returns The move result for the one supported stage.
 */
export async function moveStage(input: {
  id: string;
  stage: StageKey;
  position?: number | null;
}): Promise<{ stage: string | null; stageLocked: boolean; status: string }> {
  if (input.stage !== "closed") {
    throw new Error("The engine has no route for this Board move.");
  }

  await rejectApplication(input.id, "Moved to Closed on the Board.");

  return { stage: "closed", stageLocked: true, status: "withdrawn" };
}

/**
 * @param id The application to archive. The engine rejects it, which is Overture's withdraw.
 * @returns The card's new state.
 */
export async function withdrawApplication(id: string) {
  await rejectApplication(id, "Archived from the Board.");

  return { stage: "closed", stageLocked: true, status: "withdrawn" };
}

/**
 * The engine records one append-only timeline, so a user stage undo has no separate record to restore.
 * @param _id The application whose move the user wants undone.
 * @returns Never; throws.
 */
export async function undoStage(_id: string): Promise<never> {
  await Promise.resolve();

  throw new Error("The engine cannot undo a Board move.");
}

/** @returns The Board query. */
export function useBoard() {
  return useQuery({ queryFn: async () => fetchBoard(), queryKey: ["board"] });
}

/**
 * @param id The selected application, or null while the sheet is closed.
 * @returns The detail query.
 */
export function useApplication(id: string | null) {
  return useQuery({
    enabled: id !== null,
    queryFn: async () => fetchApplication(id ?? ""),
    queryKey: ["application", id],
  });
}

/**
 * @returns A mutation that rejects the card dropped on Closed.
 */
export function useMoveStage() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: moveStage,
    onSuccess: async (_data, variables) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["board"] }),
        client.invalidateQueries({ queryKey: ["application", variables.id] }),
        client.invalidateQueries({ queryKey: ["home"] }),
        client.invalidateQueries({ queryKey: ["nav"] }),
        client.invalidateQueries({ queryKey: ["ready"] }),
      ]);
    },
  });
}

/** @returns A mutation that fails: the engine has no undo route. */
export function useUndoStage() {
  return useMutation({ mutationFn: undoStage });
}

/** @returns A mutation that rejects the archived card. */
export function useWithdraw() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: withdrawApplication,
    onSuccess: async (_data, id) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["board"] }),
        client.invalidateQueries({ queryKey: ["application", id] }),
        client.invalidateQueries({ queryKey: ["home"] }),
        client.invalidateQueries({ queryKey: ["nav"] }),
        client.invalidateQueries({ queryKey: ["ready"] }),
      ]);
    },
  });
}
