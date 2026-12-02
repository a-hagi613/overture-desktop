/**
 * Engine calls for the review and board screens (`docs/SPEC.md` §15). Every answer is checked against the shared
 * contracts before the UI sees it.
 *
 * Two local adapters stand in until the coordinated `@overture/shared` change lands: `required` on each answer
 * (optional here; a missing flag is treated as required, so the card blocks rather than approves blindly) and the
 * diagnostics response (only its bundle id is read).
 */

import {
  ApplicationAnswerSchema,
  ApplicationDetailSchema,
  ApplicationSummarySchema,
  HealthResponseSchema,
  NeedsYouResolveRequestSchema,
  TodaySummarySchema,
} from "@overture/shared";
import { z } from "zod";

import { hashAnswers } from "./answers-hash.ts";
import { engineClient } from "./engine.ts";
import type { ReviewAnswer } from "./review-card.ts";

const AnswerWithRequiredSchema = ApplicationAnswerSchema.extend({
  required: z.boolean().optional(),
});

/** An application detail whose answers may carry the engine's `required` flag. */
export const ReviewDetailSchema = ApplicationDetailSchema.extend({
  answers: z.array(AnswerWithRequiredSchema),
});

export type ReviewDetail = z.output<typeof ReviewDetailSchema>;

/** The diagnostics response. Only the bundle id is read here; the bundle itself is shown as a file. */
export const DiagnosticsResponseSchema = z.looseObject({
  bundleId: z.string().min(1),
});

/**
 * Converts the engine's answers into the card's shape. A missing `required` flag counts as required, so an empty
 * answer blocks Approve until the engine says otherwise (`docs/SPEC.md` §2.1: never approve what is not shown).
 * @param detail The application detail from the engine.
 * @returns The answers in the card's shape.
 */
export function cardAnswers(detail: ReviewDetail): ReviewAnswer[] {
  return detail.answers.map((answer) => ({
    fieldId: answer.fieldId,
    label: answer.label,
    value: answer.value,
    source: answer.source,
    flagged: answer.flagged,
    required: answer.required ?? true,
  }));
}

/**
 * The hash of the answers on screen, sent with Approve.
 * @param detail The application detail the card shows.
 * @returns The answers hash the engine checks against.
 */
export async function cardAnswersHash(detail: ReviewDetail): Promise<string> {
  return await hashAnswers(cardAnswers(detail));
}

/**
 * Applications, newest state change first (the engine's order).
 * @param state The state to filter by, or undefined for every application.
 * @returns The summaries.
 */
export async function listApplications(state?: string) {
  const query =
    state === undefined ? "" : `?state=${encodeURIComponent(state)}`;

  return engineClient().request(
    "GET",
    `/api/v1/applications${query}`,
    z.array(ApplicationSummarySchema),
  );
}

/**
 * One application with its answers, documents and timeline.
 * @param id The application id.
 * @returns The review detail.
 */
export async function getApplication(id: string): Promise<ReviewDetail> {
  return engineClient().request(
    "GET",
    `/api/v1/applications/${encodeURIComponent(id)}`,
    ReviewDetailSchema,
  );
}

/**
 * Approves an application. The hash must be the hash of the answers the user saw (§6, §9).
 * @param id The application id.
 * @param answersHash The hash of the displayed answers.
 * @returns The updated detail.
 */
export async function approveApplication(id: string, answersHash: string) {
  return engineClient().request(
    "POST",
    `/api/v1/applications/${encodeURIComponent(id)}/approve`,
    ReviewDetailSchema,
    { body: { answersHash } },
  );
}

/**
 * Rejects an application.
 * @param id The application id.
 * @returns The updated detail.
 */
export async function rejectApplication(id: string) {
  return engineClient().request(
    "POST",
    `/api/v1/applications/${encodeURIComponent(id)}/reject`,
    ReviewDetailSchema,
    { body: {} },
  );
}

/**
 * Edits answers on the card. "Remember" also saves the value to the question bank (§8).
 * @param id The application id.
 * @param edits The edited answers.
 * @returns The updated detail.
 */
export async function editAnswers(
  id: string,
  edits: readonly { fieldId: string; value: string; remember: boolean }[],
) {
  return engineClient().request(
    "PATCH",
    `/api/v1/applications/${encodeURIComponent(id)}/answers`,
    ReviewDetailSchema,
    { body: { answers: edits } },
  );
}

/**
 * Resolves a needs_you application (§6).
 * @param id The application id.
 * @param resolution Resume, reject or close.
 * @param value The typed answer, when the reason asks for one.
 * @returns The updated detail.
 */
export async function resolveNeedsYou(
  id: string,
  resolution: "resumed" | "rejected" | "closed",
  value?: string,
) {
  const body = NeedsYouResolveRequestSchema.parse(
    value === undefined ? { resolution } : { resolution, value },
  );

  return engineClient().request(
    "POST",
    `/api/v1/needs-you/${encodeURIComponent(id)}/resolve`,
    ReviewDetailSchema,
    { body },
  );
}

/**
 * @returns The engine's health snapshot.
 */
export async function getHealth() {
  return engineClient().request("GET", "/api/v1/health", HealthResponseSchema);
}

/**
 * @returns Today's numbers.
 */
export async function getToday() {
  return engineClient().request("GET", "/api/v1/today", TodaySummarySchema);
}

/**
 * Builds a redacted diagnostics bundle (§16).
 * @param request Whether to include screenshots and traces.
 * @returns The bundle id.
 */
export async function createDiagnostics(request: {
  includeScreenshots: boolean;
  includeTrace: boolean;
}) {
  return engineClient().request(
    "POST",
    "/api/v1/diagnostics",
    DiagnosticsResponseSchema,
    { body: request },
  );
}
