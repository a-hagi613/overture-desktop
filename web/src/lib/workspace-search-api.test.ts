import { describe, expect, test } from "bun:test";

import type { ApplicationSummary } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import { fetchWorkspaceSearch } from "./workspace-search-api.ts";

const summary: ApplicationSummary = {
  ats: "greenhouse",
  company: "Example Co",
  id: "app-1",
  jobId: "job-1",
  needsYouReason: null,
  place: "Example City",
  score: null,
  state: "ready",
  stateChangedAt: "2026-12-01T00:00:00.000Z",
  submittedAt: null,
  title: "Backend Engineer",
};

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

function clientAnswering(answer: ApplicationSummary[], calls: string[] = []) {
  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input) => {
      calls.push(new URL(urlOf(input)).pathname);

      await Promise.resolve();

      return Response.json(answer);
    },
  });
}

describe("workspace-search-api", () => {
  test("returns an empty result without calling the engine", async () => {
    const calls: string[] = [];
    const result = await fetchWorkspaceSearch("  ", clientAnswering([], calls));

    expect(result.query).toBe("");
    expect(result.applications).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("matches company, title or place and keeps other groups empty", async () => {
    const result = await fetchWorkspaceSearch(
      "backend",
      clientAnswering([
        summary,
        { ...summary, company: "Other", id: "app-2", title: "Designer" },
      ]),
    );

    expect(result.applications).toHaveLength(1);
    expect(result.applications[0]?.id).toBe("app-1");
    expect(result.applications[0]?.status).toBe("ready");
    expect(result.applications[0]?.stage).toBe("ready");
    expect(result.emails).toEqual([]);
    expect(result.interviews).toEqual([]);
    expect(result.reviews).toEqual([]);
  });
});
