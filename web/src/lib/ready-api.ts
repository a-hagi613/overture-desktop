/**
 * Engine-backed Ready adapter for the copied Overture Ready screen (`docs/SPEC.md` §9).
 *
 * Approve, Skip and Review answers are the engine's existing routes. Approve's `planSha256` is the same answers hash
 * the card shows, so a card whose answers changed elsewhere is refused (§6). The engine keeps no plan object, no
 * per-card send time and no resume filename on the detail contract, so those fields are honestly empty.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
} from "@overture/shared";
import type { ApplicationDetail } from "@overture/shared";

import type { EngineClient } from "./engine-client.ts";
import { EngineApiError as ClientEngineApiError } from "./engine-client.ts";
import { engineClient } from "./engine.ts";
import { cardAnswersHash } from "./p7-api.ts";

const ANSWER_SOURCES = [
  "fact",
  "consent",
  "file",
  "open_text",
  "target",
  "derived",
] as const;

const answerSchema = z.object({
  answer: z.string().nullable(),
  block: z.string().nullable(),
  byUser: z.boolean(),
  coverLetter: z.boolean(),
  factKey: z.string().nullable(),
  factRevision: z.number().nullable(),
  factSource: z.enum(["resume", "user", "review", "import"]).nullable(),
  kind: z.string(),
  label: z.string(),
  questionId: z.string(),
  required: z.boolean(),
  sentences: z.array(z.string()),
  source: z.enum(ANSWER_SOURCES).nullable(),
});

export type ReadyAnswer = z.infer<typeof answerSchema>;

const planSchema = z.object({
  answers: z.array(answerSchema),
  consentVersion: z.string(),
  coverLetter: z.array(z.string()).nullable(),
  hasGeneratedProse: z.boolean(),
  planSha256: z.string(),
  postingTitle: z.string(),
  postingUrl: z.string(),
  resume: z.object({ filename: z.string(), uploadedAt: z.number() }).nullable(),
});

export type ReadyPlan = z.infer<typeof planSchema>;

const cardSchema = z.object({
  approvedAt: z.number().nullable(),
  changes: z.array(z.string()),
  company: z.string(),
  id: z.string(),
  location: z.string().nullable(),
  logoUrl: z.string().nullable().optional(),
  plan: planSchema.nullable(),
  queuePosition: z.number().nullable(),
  readyAt: z.number().nullable(),
  score: z.number().nullable(),
  sendAt: z.number().nullable(),
  status: z.enum(["ready", "approved"]),
  strong: z.boolean(),
  title: z.string().nullable(),
});

export type ReadyCard = z.infer<typeof cardSchema>;

const readySchema = z.object({
  approved: z.number(),
  cards: z.array(cardSchema),
  nextSendAt: z.number().nullable(),
  ready: z.number(),
});

export type ReadyResponse = z.infer<typeof readySchema>;

/**
 * One refused Ready action. `code` is `plan_changed` when the answers changed since the card was shown.
 */
export class ReadyApiError extends Error {
  code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
    this.name = "ReadyApiError";
  }
}

const STRONG_SCORE = 80;
const READY_STATES = new Set(["ready", "approved", "queued"]);

/**
 * @param iso An engine timestamp.
 * @returns Milliseconds since the epoch, or null.
 */
function epochOf(iso: string | null): number | null {
  return iso === null ? null : Date.parse(iso);
}

/**
 * Overture's answer source words for the engine's sources.
 * @param source The engine's answer source.
 * @returns The Ready screen's source, or null when the desktop has no value.
 */
function readySourceOf(source: string): (typeof ANSWER_SOURCES)[number] | null {
  switch (source) {
    case "fact":
    case "bank": {
      return "fact";
    }

    case "writing": {
      return "open_text";
    }

    case "file": {
      return "file";
    }

    case "guess": {
      return "derived";
    }

    case "user": {
      return "target";
    }

    default: {
      return null;
    }
  }
}

/**
 * @param detail The engine's application detail.
 * @returns The answers the Ready cards render.
 */
function readyAnswersOf(detail: ApplicationDetail): ReadyAnswer[] {
  const documentAnswers: ReadyAnswer[] = detail.documents
    .filter(
      (document) =>
        document.kind === "cover_letter" || document.kind === "why_us",
    )
    .map((document) => ({
      answer: document.body,
      block: null,
      byUser: false,
      coverLetter: document.kind === "cover_letter",
      factKey: null,
      factRevision: null,
      factSource: null,
      kind: "open_text",
      label: document.kind === "cover_letter" ? "Cover letter" : "Why us",
      questionId: `doc:${document.kind}`,
      required: false,
      sentences: [],
      source: "open_text",
    }));

  return [
    ...detail.answers.map((answer) => ({
      answer: answer.value === "" ? null : answer.value,
      block: null,
      byUser: answer.source === "user",
      coverLetter: false,
      factKey: null,
      factRevision: null,
      factSource: null,
      kind: answer.fieldType ?? "text",
      label: answer.label,
      questionId: answer.fieldId,
      required: answer.required ?? true,
      sentences: [],
      source: readySourceOf(answer.source),
    })),
    ...documentAnswers,
  ];
}

/**
 * Builds one Ready card from one engine detail.
 * @param detail The engine detail.
 * @returns The card, or null when the application is not on the Ready screen.
 */
function readyCardOf(detail: ApplicationDetail): ReadyCard | null {
  if (!READY_STATES.has(detail.state)) {
    return null;
  }

  const answers = readyAnswersOf(detail);

  const coverLetterDocument = detail.documents.find(
    (document) => document.kind === "cover_letter",
  );

  const hasGeneratedProse =
    detail.documents.some(
      (document) =>
        document.kind === "cover_letter" || document.kind === "why_us",
    ) || detail.answers.some((answer) => answer.source === "writing");

  const approved = detail.state !== "ready";

  return {
    approvedAt: approved ? epochOf(detail.stateChangedAt) : null,
    changes: detail.flags?.map((flag) => flag.reason) ?? [],
    company: detail.company,
    id: detail.id,
    location: detail.place,
    plan: {
      answers,
      consentVersion: "",
      coverLetter:
        coverLetterDocument === undefined
          ? null
          : coverLetterDocument.body
              .split(/\n+/u)
              .map((line) => line.trim())
              .filter((line) => line.length > 0),
      hasGeneratedProse,
      planSha256: cardAnswersHash(detail),
      postingTitle: detail.title,
      postingUrl: detail.applyUrl,
      resume: null,
    },
    queuePosition: null,
    readyAt: detail.state === "ready" ? epochOf(detail.stateChangedAt) : null,
    score: detail.score,
    sendAt: null,
    status: approved ? "approved" : "ready",
    strong: detail.score !== null && detail.score >= STRONG_SCORE,
    title: detail.title,
  };
}

/**
 * @param details The Ready and Approved details the engine returned.
 * @returns The Ready response.
 */
export function readyOf(details: readonly ApplicationDetail[]): ReadyResponse {
  const cards = details.flatMap((detail) => {
    const card = readyCardOf(detail);

    return card === null ? [] : [card];
  });

  return readySchema.parse({
    approved: cards.filter((card) => card.status === "approved").length,
    cards,
    nextSendAt: null,
    ready: cards.filter((card) => card.status === "ready").length,
  });
}

/**
 * Loads every application on the Ready screen and its detail.
 * @param client The engine client, injectable for tests.
 * @returns The Ready response.
 */
export async function fetchReady(
  client: EngineClient = engineClient(),
): Promise<ReadyResponse> {
  const summaries = await client.request(
    "GET",
    "/api/v1/applications",
    z.array(ApplicationSummarySchema),
  );

  const eligible = summaries.filter((summary) =>
    READY_STATES.has(summary.state),
  );

  const details = await Promise.all(
    eligible.map(async (summary) =>
      client.request(
        "GET",
        `/api/v1/applications/${encodeURIComponent(summary.id)}`,
        ApplicationDetailSchema,
      ),
    ),
  );

  return readyOf(details);
}

/**
 * @param error Anything an engine call threw.
 * @returns The Ready screen's error code.
 */
function readyError(error: Error): ReadyApiError {
  if (error instanceof ClientEngineApiError) {
    if (error.status === 409) {
      return new ReadyApiError("plan_changed");
    }

    return new ReadyApiError(error.code ?? "request_failed");
  }

  return new ReadyApiError("request_failed");
}

interface ApproveInput {
  dwellMs?: number | undefined;
  id: string;
  planSha256: string;
}

/**
 * Approves one card with the same hash the screen showed (§6, §9).
 * @param input The card and its answers hash.
 * @returns The engine's updated detail.
 */
export async function approveCard(input: ApproveInput) {
  try {
    return await engineClient().request(
      "POST",
      `/api/v1/applications/${encodeURIComponent(input.id)}/approve`,
      ApplicationDetailSchema,
      { body: { answersHash: input.planSha256 } },
    );
  } catch (error) {
    throw readyError(
      error instanceof Error ? error : new Error("approve failed"),
    );
  }
}

/**
 * Skips a card. SPEC §6 makes ready → rejected the user's Skip.
 * @param id The application id.
 * @returns The engine's updated detail.
 */
export async function skipReadyCard(id: string) {
  try {
    return await engineClient().request(
      "POST",
      `/api/v1/applications/${encodeURIComponent(id)}/reject`,
      ApplicationDetailSchema,
      { body: { reason: "Skipped on the Ready screen." } },
    );
  } catch (error) {
    throw readyError(error instanceof Error ? error : new Error("skip failed"));
  }
}

/**
 * Saves one edited answer on a card.
 * @param input The card, the question (field id) and the new value.
 * @returns The engine's updated detail.
 */
export async function editReadyAnswer(input: {
  applicationId: string;
  questionId: string;
  value: string;
}) {
  if (input.questionId.startsWith("doc:")) {
    throw readyError(new Error("A written document cannot be edited inline."));
  }

  try {
    return await engineClient().request(
      "PATCH",
      `/api/v1/applications/${encodeURIComponent(input.applicationId)}/answers`,
      ApplicationDetailSchema,
      {
        body: {
          answers: [
            { fieldId: input.questionId, value: input.value, remember: false },
          ],
        },
      },
    );
  } catch (error) {
    throw readyError(error instanceof Error ? error : new Error("edit failed"));
  }
}

/**
 * Approves every Ready card, one engine approval at a time. Each approval still carries that card's own answers
 * hash, so a card that changed since it was shown is refused rather than approved blind.
 * @returns The approved and refused cards.
 */
export async function sendAllReady() {
  const ready = await fetchReady();

  const results = await Promise.all(
    ready.cards
      .flatMap((card) =>
        card.status === "ready" && card.plan !== null
          ? [{ card, planSha256: card.plan.planSha256 }]
          : [],
      )
      .map(async ({ card, planSha256 }) => {
        try {
          await approveCard({ id: card.id, planSha256 });

          return {
            approved: { approvedAt: Date.now(), id: card.id, planSha256 },
          };
        } catch (error) {
          return {
            refused: {
              error:
                error instanceof ReadyApiError ? error.code : "request_failed",
              id: card.id,
            },
          };
        }
      }),
  );

  const approved = results.flatMap((result) =>
    result.approved === undefined ? [] : [result.approved],
  );

  const refused = results.flatMap((result) =>
    result.refused === undefined ? [] : [result.refused],
  );

  const needsReview: string[] = [];

  return {
    approved,
    needsReview,
    refused,
    remaining: ready.ready - approved.length,
  };
}

function useInvalidateReady() {
  const client = useQueryClient();

  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["ready"] }),
      client.invalidateQueries({ queryKey: ["home"] }),
      client.invalidateQueries({ queryKey: ["nav"] }),
      client.invalidateQueries({ queryKey: ["board"] }),
      client.invalidateQueries({ queryKey: ["application"] }),
      client.invalidateQueries({ queryKey: ["profile-facts"] }),
    ]);
  };
}

/** @returns The Ready query. */
export function useReady() {
  return useQuery({
    queryFn: async () => fetchReady(),
    queryKey: ["ready"],
    retry: 1,
  });
}

/** @returns A mutation that approves one card. */
export function useApprove() {
  const invalidate = useInvalidateReady();

  return useMutation({ mutationFn: approveCard, onSuccess: invalidate });
}

/** @returns A mutation that approves every Ready card. */
export function useSendAll() {
  const invalidate = useInvalidateReady();

  return useMutation({ mutationFn: sendAllReady, onSuccess: invalidate });
}

/** @returns A mutation that skips a card. */
export function useSkipReady() {
  const invalidate = useInvalidateReady();

  return useMutation({ mutationFn: skipReadyCard, onSuccess: invalidate });
}

/** @returns A mutation that saves an edited answer. */
export function useEditAnswer() {
  const invalidate = useInvalidateReady();

  return useMutation({ mutationFn: editReadyAnswer, onSuccess: invalidate });
}
