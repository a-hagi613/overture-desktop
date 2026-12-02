import { describe, expect, test } from "bun:test";

import type { MatchesResponse } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  bandLabelOf,
  loadMatches,
  matchRowOf,
  scoreLabelOf,
} from "./matches-api.ts";

type JsonValue = object | string | number | boolean | null;

const row: MatchesResponse["items"][number] = {
  applicationId: null,
  ats: "greenhouse",
  band: "strong",
  breakdown: null,
  company: "Example Co",
  family: "greenhouse",
  id: "job-1",
  location: "Example City",
  postedAt: "2026-11-30T12:00:00.000Z",
  score: 91,
  state: "discovered",
  stateChangedAt: null,
  title: "Engineer",
  workMode: "remote",
};

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

function clientAnswering(answers: JsonValue[], urls: string[] = []) {
  let index = 0;

  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input) => {
      urls.push(new URL(urlOf(input)).search);

      const answer = answers[index] ?? answers.at(-1);
      index += 1;

      await Promise.resolve();

      return Response.json(answer ?? null);
    },
  });
}

describe("matches-api", () => {
  test("maps a row and leaves reasons honest", () => {
    const mapped = matchRowOf(row);

    expect(mapped.reasons).toEqual([]);
    expect(mapped.postedAt).toBe(Date.parse("2026-11-30T12:00:00.000Z"));
    expect(mapped.band).toBe("strong");
  });

  test("walks cursors to the requested page", async () => {
    const urls: string[] = [];

    const client = clientAnswering(
      [
        { items: [row], nextCursor: "cursor-2", sort: "score", total: 30 },
        { items: [row], nextCursor: null, sort: "score", total: 30 },
      ],
      urls,
    );

    const page = await loadMatches(2, client);

    expect(urls).toEqual(["?limit=25", "?limit=25&cursor=cursor-2"]);
    expect(page.page).toBe(2);
    expect(page.pageSize).toBe(25);
    expect(page.totalPages).toBe(2);
  });

  test("labels scores and bands", () => {
    expect(scoreLabelOf(null)).toBe("Scoring…");
    expect(scoreLabelOf(88)).toBe("88% match");
    expect(bandLabelOf(null)).toBeNull();
    expect(bandLabelOf("possible")).toBe("Possible fit");
  });
});
