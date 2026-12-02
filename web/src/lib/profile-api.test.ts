import { describe, expect, test } from "bun:test";

import type { SearchProfile, Settings } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  fetchCurrentResumeWith,
  fetchProfileFactsWith,
  fetchProfileSettingsWith,
  fetchStrengthenWith,
  fetchTargetsWith,
  saveProfileFactsWith,
  saveTargetsWith,
} from "./profile-api.ts";

type JsonValue = object | string | number | boolean | null;

const settings: Settings = {
  dailyLimit: 10,
  dailyLimitEnabled: true,
  guessWhitelist: {
    age18Plus: false,
    howDidYouHear: true,
    preferredName: true,
  },
  keepAwake: true,
  scoreDailyLimit: 10,
  timeZone: "UTC",
};

const profile: SearchProfile = {
  active: true,
  backfillDays: 7,
  excludedEmployers: ["Old Co"],
  id: "default",
  places: ["city:xx:example-city"],
  titles: ["Backend Engineer"],
  workModes: ["remote"],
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

describe("profile-api", () => {
  test("maps the saved search profile to targets and the live count", async () => {
    const client = clientWith(({ method, path }) => {
      if (method === "GET" && path === "/api/v1/search-profiles") {
        return { profiles: [profile] };
      }

      return { count: 12 };
    });

    const targets = await fetchTargetsWith(client);

    expect(targets.targets.roles).toEqual(["Backend Engineer"]);
    expect(targets.targets.locations).toEqual(["city:xx:example-city"]);
    expect(targets.matchedCount).toBe(12);
    expect(targets.places[0]?.id).toBe("city:xx:example-city");
  });

  test("saves targets as the one search profile", async () => {
    const calls: string[] = [];

    const client = clientWith(({ method, path }) => {
      if (path === "/api/v1/search-profiles" && method === "PUT") {
        return { profiles: [profile] };
      }

      if (path === "/api/v1/matches/count") {
        return { count: 3 };
      }

      return { profiles: [profile] };
    }, calls);

    await saveTargetsWith(
      {
        locations: ["city:xx:example-city"],
        roles: ["Backend Engineer"],
        unresolvedLocations: [],
        unresolvedRoles: [],
      },
      client,
    );

    expect(calls).toContain("PUT /api/v1/search-profiles");
  });

  test("merges facts and saved answers for the Profile screen", async () => {
    const client = clientWith(({ path }) => {
      if (path === "/api/v1/facts") {
        return {
          entries: [{ key: "email", source: "resume" }],
          facts: { email: "person@example.test" },
        };
      }

      return {
        entries: [
          {
            key: "q:notice",
            label: "Notice",
            scope: null,
            source: "user",
            value: "2 weeks",
          },
        ],
      };
    });

    const facts = await fetchProfileFactsWith(client);

    expect(
      facts.facts.some(
        (fact) => fact.key === "email" && fact.source === "resume",
      ),
    ).toBe(true);
    expect(
      facts.facts.some(
        (fact) => fact.key === "q:notice" && fact.value === "2 weeks",
      ),
    ).toBe(true);
  });

  test("saves fact edits into facts and question edits into the bank", async () => {
    const calls: string[] = [];

    const client = clientWith(({ method, path }) => {
      if (method === "PUT") {
        return path === "/api/v1/facts"
          ? { facts: { email: "new@example.test" } }
          : { entries: [] };
      }

      if (path === "/api/v1/facts") {
        return { entries: [], facts: { email: "old@example.test" } };
      }

      return { entries: [] };
    }, calls);

    await saveProfileFactsWith(
      [
        { key: "email", value: "new@example.test" },
        { key: "q:notice", value: "2 weeks" },
      ],
      client,
    );

    expect(calls).toContain("PUT /api/v1/facts");
    expect(calls).toContain("PUT /api/v1/question-bank");
  });

  test("reads languages and the engine time zone", async () => {
    const client = clientWith(({ path }) =>
      path === "/api/v1/settings"
        ? settings
        : { entries: [], facts: { languages: "en, de" } },
    );

    const result = await fetchProfileSettingsWith(client);

    expect(result.languages).toEqual(["en", "de"]);
    expect(result.timezone).toBe("UTC");
    expect(result.pendingTimezone).toBeNull();
  });

  test("reports an uploaded resume without pretending to have its bytes", async () => {
    const client = clientWith(() => ({
      gapsDone: true,
      planChosen: true,
      preferencesSaved: true,
      resumeUploaded: true,
      signedIn: true,
      started: true,
    }));

    const resume = await fetchCurrentResumeWith(client);

    expect(resume?.id).toBe("engine-resume");
    expect(resume?.bytes).toBe(0);
    expect(resume?.pages).toBe(0);
  });

  test("offers the optional facts the profile still misses", async () => {
    const client = clientWith(({ path }) =>
      path === "/api/v1/facts"
        ? { entries: [], facts: { email: "person@example.test" } }
        : { entries: [] },
    );

    const strengthen = await fetchStrengthenWith(client);

    expect(strengthen.facts.some((fact) => fact.key === "postal_code")).toBe(
      true,
    );
    expect(strengthen.facts.some((fact) => fact.key === "email")).toBe(false);
  });
});
