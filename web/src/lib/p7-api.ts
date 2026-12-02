/**
 * Engine calls for the review and board screens (`docs/SPEC.md` §15). Every response is checked against the
 * canonical `@overture/shared` contracts before the UI sees it.
 *
 * `required` is optional on the shared answer contract. The card treats a missing flag as required, so an empty
 * answer blocks Approve until the engine says otherwise (`docs/SPEC.md` §2.1: never approve what is not shown).
 */

import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
  DiagnosticsResponseSchema,
  HealthResponseSchema,
  NeedsYouResolveRequestSchema,
  TodaySummarySchema,
  hashAnswers,
} from "@overture/shared";
import type { ApplicationDetail, DiagnosticsRequest } from "@overture/shared";
import { z } from "zod";

import { engineClient } from "./engine.ts";
import type { ReviewAnswer } from "./review-card.ts";

/** One application on the review screen, exactly as the shared contract parses it. */
export type ReviewDetail = ApplicationDetail;

/**
 * Converts the engine's answers into the card's shape. A missing `required` flag counts as required, so an empty
 * answer blocks Approve until the engine says otherwise (`docs/SPEC.md` §2.1: never approve what is not shown).
 * @param detail The application detail from the engine.
 * @returns The answers in the card's shape.
 */
export function cardAnswers(detail: ReviewDetail): ReviewAnswer[] {
  return detail.answers.map((answer) => {
    const mapped: ReviewAnswer = {
      fieldId: answer.fieldId,
      label: answer.label,
      value: answer.value,
      source: answer.source,
      flagged: answer.flagged,
      required: answer.required ?? true,
    };

    if (answer.fieldType !== undefined) {
      mapped.fieldType = answer.fieldType;
    }

    return mapped;
  });
}

/**
 * The hash of the answers on screen, sent with Approve.
 * @param detail The application detail the card shows.
 * @returns The answers hash the engine checks against.
 */
export function cardAnswersHash(detail: ReviewDetail): string {
  return hashAnswers(cardAnswers(detail));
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
    ApplicationDetailSchema,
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
    ApplicationDetailSchema,
    { body: { answersHash } },
  );
}

/**
 * Rejects an application.
 * @param id The application id.
 * @param reason The user's optional note, kept on this computer's timeline.
 * @returns The updated detail.
 */
export async function rejectApplication(id: string, reason?: string) {
  return engineClient().request(
    "POST",
    `/api/v1/applications/${encodeURIComponent(id)}/reject`,
    ApplicationDetailSchema,
    { body: reason === undefined || reason === "" ? {} : { reason } },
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
    ApplicationDetailSchema,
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
    ApplicationDetailSchema,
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
 * @returns The full bundle the engine returned.
 */
export async function createDiagnostics(request: DiagnosticsRequest) {
  return engineClient().request(
    "POST",
    "/api/v1/diagnostics",
    DiagnosticsResponseSchema,
    { body: request },
  );
}
