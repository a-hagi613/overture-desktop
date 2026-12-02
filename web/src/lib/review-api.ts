/**
 * Engine-backed Review adapter for the copied Overture Review screen (`docs/SPEC.md` §8, §9).
 *
 * The engine does not keep an open-review feed: a question waits when a `needs_you` card has a blank required answer.
 * This adapter derives those questions from the engine's details, answers them through `PATCH …/answers` (Remember
 * writes to the question bank) and resumes the card through `POST /api/v1/needs-you/:id/resolve`.
 */

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
} from "@overture/shared";
import type { ApplicationDetail } from "@overture/shared";

import type { EngineClient } from "./engine-client.ts";
import { EngineApiError } from "./engine-client.ts";
import { engineClient } from "./engine.ts";

export const QUESTION_FIELD_TYPES = [
  "text",
  "textarea",
  "select",
  "multiselect",
  "radio",
  "checkbox",
  "file",
  "date",
  "number",
  "email",
  "phone",
  "url",
] as const;

export const REVIEW_CATEGORIES = [
  "availability",
  "experience",
  "work_authorization",
  "links",
  "languages",
  "identity",
  "eeo",
  "other",
] as const;

export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number];

const reviewApplicationSchema = z.object({
  applicationId: z.string(),
  company: z.string(),
  title: z.string(),
  postingId: z.string(),
});

const reviewSchema = z.object({
  id: z.string(),
  prompt: z.string(),
  fieldType: z.enum(QUESTION_FIELD_TYPES),
  options: z.array(z.string()),
  factKey: z.string().nullable(),
  scope: z.string(),
  factLabel: z.string().nullable(),
  category: z.enum(REVIEW_CATEGORIES),
  unlocked: z.number(),
  companies: z.number(),
  applications: z.array(reviewApplicationSchema),
  saveForFutureDefault: z.boolean(),
  createdAt: z.number(),
});

export const reviewsResponseSchema = z.object({
  reviews: z.array(reviewSchema),
  totalApplications: z.number(),
});

export type Review = z.infer<typeof reviewSchema>;

export type ReviewsResponse = z.infer<typeof reviewsResponseSchema>;

export interface ReviewApplicationGroup {
  applicationId: string;
  company: string;
  title: string;
  postingId: string;
  questions: Review[];
}

const answerResponseSchema = z.object({
  reviewId: z.string(),
  applicationIds: z.array(z.string()),
  readyCount: z.number(),
  saveForFuture: z.boolean(),
  factKey: z.string().nullable(),
  scope: z.string(),
});

export type ReviewAnswerResult = z.infer<typeof answerResponseSchema>;

const batchAnswerResponseSchema = z.object({
  answers: z.array(answerResponseSchema.omit({ readyCount: true })),
  applicationIds: z.array(z.string()),
  readyCount: z.number(),
});

export type ReviewBatchAnswerResult = z.infer<typeof batchAnswerResponseSchema>;

/**
 * Folds the open Reviews into one card per Application. A shared question is the same Review attached to several
 * Applications, so it appears in each card but is answered once for all of them.
 * @param reviews The open Reviews, each listing the Applications waiting on it.
 * @returns Applications with at least one open question, most questions first.
 */
export function groupReviewsByApplication(reviews: readonly Review[]) {
  const groups = new Map<string, ReviewApplicationGroup>();

  for (const review of reviews) {
    for (const application of review.applications) {
      const existing = groups.get(application.applicationId);

      if (existing === undefined) {
        groups.set(application.applicationId, {
          applicationId: application.applicationId,
          company: application.company,
          postingId: application.postingId,
          questions: [review],
          title: application.title,
        });

        continue;
      }

      existing.questions.push(review);
    }
  }

  const grouped = [...groups.values()];

  for (const group of grouped) {
    group.questions.sort((left, right) => left.createdAt - right.createdAt);
  }

  return grouped.toSorted(
    (left, right) =>
      right.questions.length - left.questions.length ||
      left.company.localeCompare(right.company) ||
      left.title.localeCompare(right.title),
  );
}

/**
 * Counts how many Applications beyond this one wait on the same question.
 * @param review A Review attached to one or more Applications.
 * @param applicationId The Application whose form is open.
 * @returns The number of other Applications the answer also fills.
 */
export function sharedApplicationCount(review: Review, applicationId: string) {
  return review.applications.filter(
    (application) => application.applicationId !== applicationId,
  ).length;
}

/**
 * The topic a question belongs to, from its wording. The engine stores no review category, so this is a display
 * grouping only; it never decides an answer.
 * @param label The question label.
 * @returns One of Overture's categories.
 */
export function reviewCategoryOf(label: string): ReviewCategory {
  const lower = label.toLowerCase();

  if (/work\s+authori|sponsor|visa|right\s+to\s+work/u.test(lower)) {
    return "work_authorization";
  }

  if (/linkedin|github|website|portfolio|url/u.test(lower)) {
    return "links";
  }

  if (/language|fluent|speak/u.test(lower)) {
    return "languages";
  }

  if (/start\s+date|notice|availability|relocat|when\s+can/u.test(lower)) {
    return "availability";
  }

  if (/gender|race|ethnic|veteran|disabilit|hispanic/u.test(lower)) {
    return "eeo";
  }

  if (/experience|years|degree|education|employer/u.test(lower)) {
    return "experience";
  }

  if (/name|email|phone|address|city|country|pronoun/u.test(lower)) {
    return "identity";
  }

  return "other";
}

/**
 * @param fieldType The engine's field type, when it sent one.
 * @returns A field type the copied answer control knows.
 */
function reviewFieldTypeOf(
  fieldType: string | undefined,
): (typeof QUESTION_FIELD_TYPES)[number] {
  return (
    QUESTION_FIELD_TYPES.find((candidate) => candidate === fieldType) ?? "text"
  );
}

/**
 * Encodes a review id without losing a field id that itself contains a colon.
 * @param applicationId The application.
 * @param fieldId The engine's answer field id.
 * @returns The review id.
 */
function reviewIdOf(applicationId: string, fieldId: string): string {
  return `${encodeURIComponent(applicationId)}::${encodeURIComponent(fieldId)}`;
}

/**
 * @param reviewId A review id built by this adapter.
 * @returns The application and field ids, or null when the id is foreign.
 */
export function parseReviewId(
  reviewId: string,
): { applicationId: string; fieldId: string } | null {
  const parts = reviewId.split("::");

  if (parts.length !== 2) {
    return null;
  }

  try {
    return {
      applicationId: decodeURIComponent(parts[0] ?? ""),
      fieldId: decodeURIComponent(parts[1] ?? ""),
    };
  } catch {
    return null;
  }
}

/**
 * @param detail One needs-you application detail.
 * @returns One open question per blank required answer.
 */
export function reviewsOf(detail: ApplicationDetail): Review[] {
  return detail.answers
    .filter((answer) => (answer.required ?? true) && answer.value.trim() === "")
    .map((answer) => ({
      applications: [
        {
          applicationId: detail.id,
          company: detail.company,
          postingId: detail.jobId,
          title: detail.title,
        },
      ],
      category: reviewCategoryOf(answer.label),
      companies: 1,
      createdAt: Date.parse(detail.stateChangedAt),
      factKey: null,
      factLabel: null,
      fieldType: reviewFieldTypeOf(answer.fieldType),
      id: reviewIdOf(detail.id, answer.fieldId),
      options: [],
      prompt: answer.label,
      saveForFutureDefault: true,
      scope: "",
      unlocked: 1,
    }));
}

/**
 * @param details The needs-you details the engine returned.
 * @returns The Review screen's response.
 */
export function reviewsResponseOf(
  details: readonly ApplicationDetail[],
): ReviewsResponse {
  const reviews = details.flatMap((detail) => reviewsOf(detail));

  return reviewsResponseSchema.parse({
    reviews,
    totalApplications: new Set(
      reviews.flatMap((review) =>
        review.applications.map((application) => application.applicationId),
      ),
    ).size,
  });
}

/**
 * Loads every needs-you card and derives its open questions.
 * @param client The engine client, injectable for tests.
 * @returns The reviews.
 */
export async function fetchReviews(
  client: EngineClient = engineClient(),
): Promise<ReviewsResponse> {
  const summaries = await client.request(
    "GET",
    "/api/v1/applications",
    z.array(ApplicationSummarySchema),
  );

  const needed = summaries.filter(
    (summary) =>
      summary.state === "needs_you" || summary.state === "maybe_submitted",
  );

  const details = await Promise.all(
    needed.map(async (summary) =>
      client.request(
        "GET",
        `/api/v1/applications/${encodeURIComponent(summary.id)}`,
        ApplicationDetailSchema,
      ),
    ),
  );

  return reviewsResponseOf(details);
}

/**
 * Saves the answers for one review and resumes the application that was waiting on them.
 * @param applicationId The application.
 * @param answers The review answers for that application.
 * @param client The engine client.
 */
async function answerApplication(
  applicationId: string,
  answers: readonly { fieldId: string; value: string; remember: boolean }[],
  client: EngineClient,
) {
  await client.request(
    "PATCH",
    `/api/v1/applications/${encodeURIComponent(applicationId)}/answers`,
    ApplicationDetailSchema,
    { body: { answers } },
  );

  try {
    await client.request(
      "POST",
      `/api/v1/needs-you/${encodeURIComponent(applicationId)}/resolve`,
      ApplicationDetailSchema,
      { body: { resolution: "resumed" } },
    );
  } catch (error) {
    // A ready card with a blank answer is not in needs_you, so resuming it is not part of this action.
    if (!(error instanceof EngineApiError)) {
      throw error;
    }
  }
}

/**
 * Answers one review.
 * @param reviewId The review id.
 * @param value The person's answer.
 * @param saveForFuture Whether Remember should store it in the question bank.
 * @returns The answer result.
 */
export async function answerReview(
  reviewId: string,
  value: string,
  saveForFuture: boolean,
): Promise<ReviewAnswerResult> {
  const parsed = parseReviewId(reviewId);

  if (parsed === null) {
    throw new Error("That review id is not from this screen.");
  }

  await answerApplication(
    parsed.applicationId,
    [{ fieldId: parsed.fieldId, remember: saveForFuture, value }],
    engineClient(),
  );

  return answerResponseSchema.parse({
    applicationIds: [parsed.applicationId],
    factKey: null,
    readyCount: 0,
    reviewId,
    saveForFuture,
    scope: "",
  });
}

/**
 * Answers several reviews, one server write per application.
 * @param answers The review answers.
 * @returns The batch result.
 */
export async function answerReviewBatch(
  answers: readonly {
    reviewId: string;
    value: string;
    saveForFuture: boolean;
  }[],
): Promise<ReviewBatchAnswerResult> {
  const byApplication = new Map<
    string,
    { fieldId: string; value: string; remember: boolean }[]
  >();

  const reviewIdsByApplication = new Map<string, string[]>();

  for (const answer of answers) {
    const parsed = parseReviewId(answer.reviewId);

    if (parsed === null) {
      throw new Error("That review id is not from this screen.");
    }

    const edits = byApplication.get(parsed.applicationId) ?? [];

    edits.push({
      fieldId: parsed.fieldId,
      remember: answer.saveForFuture,
      value: answer.value,
    });
    byApplication.set(parsed.applicationId, edits);

    const ids = reviewIdsByApplication.get(parsed.applicationId) ?? [];

    ids.push(answer.reviewId);
    reviewIdsByApplication.set(parsed.applicationId, ids);
  }

  const client = engineClient();

  await Promise.all(
    [...byApplication].map(async ([applicationId, edits]) =>
      answerApplication(applicationId, edits, client),
    ),
  );

  return batchAnswerResponseSchema.parse({
    answers: answers.map((answer) => {
      const parsed = parseReviewId(answer.reviewId);

      return {
        applicationIds: parsed === null ? [] : [parsed.applicationId],
        factKey: null,
        reviewId: answer.reviewId,
        saveForFuture: answer.saveForFuture,
        scope: "",
      };
    }),
    applicationIds: [...byApplication.keys()],
    readyCount: 0,
  });
}

/**
 * Skips the application the question belongs to. The engine's Skip is `ready → rejected`; a later question in the
 * same form is ignored once the card is already rejected.
 * @param reviewId The review id.
 * @returns An empty acknowledgement.
 */
export async function dismissReview(reviewId: string) {
  const parsed = parseReviewId(reviewId);

  if (parsed === null) {
    throw new Error("That review id is not from this screen.");
  }

  try {
    await engineClient().request(
      "POST",
      `/api/v1/applications/${encodeURIComponent(parsed.applicationId)}/reject`,
      ApplicationDetailSchema,
      { body: { reason: "Skipped on the Review screen." } },
    );
  } catch (error) {
    if (!(error instanceof EngineApiError && error.status === 409)) {
      throw error;
    }
  }

  return { ok: true };
}

/** @returns The Review query. */
export function useReviews() {
  return useQuery({
    queryKey: ["reviews"],
    queryFn: async () => fetchReviews(),
  });
}
