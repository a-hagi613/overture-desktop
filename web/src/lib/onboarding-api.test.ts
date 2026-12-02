import { describe, expect, test } from "bun:test";

import type { OnboardingProgress, SearchProfile } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  fetchOnboardingGaps,
  fetchOnboardingMatches,
  fetchOnboardingState,
  finishOnboardingStep,
  saveOnboardingPlan,
} from "./onboarding-api.ts";

type JsonValue = object | string | number | boolean | null;

const progress: OnboardingProgress = {
  gapsDone: true,
  planChosen: false,
  preferencesSaved: true,
  resumeUploaded: true,
  signedIn: true,
  started: false,
};

const profile: SearchProfile = {
  active: true,
  backfillDays: 7,
  excludedEmployers: ["Old Co"],
  id: "default",
  places: [],
  titles: ["Engineer"],
  workModes: [],
};

type Handler = (input: { method: string; path: string }) => JsonValue;

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

function clientWith(handler: Handler, calls: string[] = []) {
  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input, init) => {
      const url = new URL(urlOf(input));
      const method = init?.method ?? "GET";

      calls.push(`${method} ${url.pathname}`);

      await Promise.resolve();

      return Response.json(handler({ method, path: url.pathname }));
    },
  });
}

describe("onboarding-api", () => {
  test("derives the step, resume and skipped employers from the engine", async () => {
    const client = clientWith(({ path }) => {
      if (path === "/api/v1/onboarding") {
        return progress;
      }

      if (path === "/api/v1/facts") {
        return {
          entries: [{ key: "current_employer", source: "resume" }],
          facts: { current_employer: "Current Co" },
        };
      }

      return { profiles: [profile] };
    });

    const state = await fetchOnboardingState(client);

    expect(state.step).toBe(5);
    expect(state.needsOnboarding).toBe(true);
    expect(state.onboardedAt).toBeNull();
    expect(state.currentEmployer).toBe("Current Co");
    expect(state.resume?.id).toBe("engine-resume");
    expect(state.skipCompanies.map((company) => company.reason)).toEqual([
      "current_employer",
      "user",
    ]);
  });

  test("records sign-in through the engine route", async () => {
    const calls: string[] = [];

    const client = clientWith(({ path }) => {
      if (path === "/api/v1/onboarding") {
        return { ...progress, signedIn: true };
      }

      if (path === "/api/v1/facts") {
        return { entries: [], facts: {} };
      }

      if (path === "/api/v1/search-profiles") {
        return { profiles: [] };
      }

      return { ok: true };
    }, calls);

    const state = await finishOnboardingStep(1, client);

    expect(calls).toContain("POST /api/v1/onboarding/signed-in");
    expect(state.step).toBe(5);
  });

  test("pre-fills the gap fields from confirmed facts", async () => {
    const client = clientWith(({ path }) =>
      path === "/api/v1/facts"
        ? {
            entries: [{ key: "email", source: "resume" }],
            facts: { email: "person@example.test" },
          }
        : { profiles: [] },
    );

    const gaps = await fetchOnboardingGaps(client);
    const email = gaps.fields.find((field) => field.key === "email");

    expect(email?.confirmed).toBe(true);
    expect(email?.label).toBe("Job-search email");
    expect(email?.source).toBe("resume");
    expect(email?.value).toBe("person@example.test");
  });

  test("maps the preview without inventing reasons", async () => {
    const client = clientWith(({ path }) =>
      path === "/api/v1/matches/preview"
        ? {
            matches: [
              {
                company: "Example Co",
                id: "job-1",
                place: "Example City",
                score: 90,
                title: "Engineer",
              },
            ],
          }
        : {},
    );

    const matches = await fetchOnboardingMatches(client);

    expect(matches.matches[0]?.why).toEqual([]);
    expect(matches.matches[0]?.reason).toBeNull();
    expect(matches.matches[0]?.strong).toBe(true);
    expect(matches.poolCount).toBe(1);
  });

  test("records the chosen plan", async () => {
    const calls: string[] = [];

    const client = clientWith(({ path }) => {
      if (path === "/api/v1/onboarding/plan") {
        return { ok: true };
      }

      return { matches: [] };
    }, calls);

    const matches = await saveOnboardingPlan("free_trial", client);

    expect(calls).toContain("POST /api/v1/onboarding/plan");
    expect(matches.planKind).toBe("free_trial");
  });
});
