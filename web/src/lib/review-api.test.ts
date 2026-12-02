import { describe, expect, test } from "bun:test";

import type { ApplicationDetail, ApplicationSummary } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  fetchReviews,
  groupReviewsByApplication,
  parseReviewId,
  reviewCategoryOf,
  reviewsOf,
  sharedApplicationCount,
} from "./review-api.ts";

const detail: ApplicationDetail = {
  answers: [
    {
      fieldId: "f-1",
      flagged: false,
      label: "Work authorization",
      required: true,
      source: "blank",
      value: "",
    },
    {
      fieldId: "f-2",
      flagged: false,
      label: "Email",
      required: true,
      source: "fact",
      value: "person@example.test",
    },
    {
      fieldId: "f-3",
      flagged: false,
      label: "Optional note",
      required: false,
      source: "blank",
      value: "",
    },
  ],
  applyUrl: "https://boards.example.test/jobs/1",
  approvedHash: null,
  ats: "greenhouse",
  company: "Example Co",
  documents: [],
  id: "app-1",
  jobId: "job-1",
  needsYouReason: "missing_answer",
  place: "Example City",
  score: 80,
  state: "needs_you",
  stateChangedAt: "2026-12-01T12:00:00.000Z",
  submittedAt: null,
  timeline: [],
  title: "Engineer",
};

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

const summary: ApplicationSummary = {
  ats: detail.ats,
  company: detail.company,
  id: detail.id,
  jobId: detail.jobId,
  needsYouReason: detail.needsYouReason,
  place: detail.place,
  score: detail.score,
  state: detail.state,
  stateChangedAt: detail.stateChangedAt,
  submittedAt: detail.submittedAt,
  title: detail.title,
};

describe("review-api", () => {
  test("turns only blank required answers into open questions", () => {
    const reviews = reviewsOf(detail);

    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.prompt).toBe("Work authorization");
    expect(reviews[0]?.category).toBe("work_authorization");
    expect(reviews[0]?.applications[0]?.applicationId).toBe("app-1");
    expect(reviews[0]?.options).toEqual([]);
  });

  test("round-trips an id without losing its field id", () => {
    const parsed = parseReviewId(
      `${encodeURIComponent("app:1")}::${encodeURIComponent("f:1")}`,
    );

    expect(parsed).toEqual({ applicationId: "app:1", fieldId: "f:1" });
    expect(parseReviewId("foreign")).toBeNull();
  });

  test("groups one question per application", () => {
    const reviews = reviewsOf(detail);
    const groups = groupReviewsByApplication(reviews);
    const firstQuestion = groups[0]?.questions[0];

    expect(groups).toHaveLength(1);
    expect(firstQuestion).toBeDefined();

    if (firstQuestion !== undefined) {
      expect(sharedApplicationCount(firstQuestion, "another")).toBe(1);
    }
  });

  test("categorises questions from their wording", () => {
    expect(reviewCategoryOf("Do you need visa sponsorship?")).toBe(
      "work_authorization",
    );
    expect(reviewCategoryOf("LinkedIn URL")).toBe("links");
    expect(reviewCategoryOf("When can you start?")).toBe("availability");
    expect(reviewCategoryOf("Favourite colour")).toBe("other");
  });

  test("loads only needs-you cards", async () => {
    const paths: string[] = [];

    const summaries: ApplicationSummary[] = [
      summary,
      { ...summary, id: "app-2", state: "ready" },
    ];

    const client = createEngineClient({
      baseUrl: "http://engine.test",
      token: "test-token",
      fetch: async (input) => {
        const path = new URL(urlOf(input)).pathname;

        paths.push(path);

        await Promise.resolve();

        return Response.json(
          path === "/api/v1/applications" ? summaries : detail,
        );
      },
    });

    const reviews = await fetchReviews(client);

    expect(paths).toEqual([
      "/api/v1/applications",
      "/api/v1/applications/app-1",
    ]);
    expect(reviews.totalApplications).toBe(1);
  });
});
