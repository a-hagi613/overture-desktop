import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { FREEHIRE_SOURCES } from "@overture/shared/ats";
import {
  FreehireJobPayloadSchema,
  normaliseFreehireJob,
} from "@overture/shared/freehire";
import { OVERTURE_VERSION, overtureUserAgent } from "@overture/shared/version";

import {
  createFreehireJobSource,
  FREEHIRE_MAX_OFFSET,
  FREEHIRE_SOURCE_TYPES,
  searchRequestFor,
} from "@overture/engine/sources/freehire-client";
import { JobSourceError } from "@overture/engine/sources/source";

const root = join(import.meta.dir, "..", "..");

async function noSleep(): Promise<void> {
  await Promise.resolve();
}

function fixture(name: string): string {
  return readFileSync(join(root, "fixtures", "freehire", name), "utf8");
}

interface RecordedRequest {
  url: string;
  init: RequestInit | undefined;
}

function jsonResponse(
  body: string,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, {
    headers: { "content-type": "application/json", ...headers },
    status,
  });
}

function scriptedFetch(responses: readonly (() => Response)[]) {
  const calls: RecordedRequest[] = [];
  let index = 0;

  return {
    calls,
    fetchImpl: async (url: string, init?: RequestInit) => {
      await Promise.resolve();

      calls.push({ init, url });

      const next = responses[Math.min(index, responses.length - 1)];

      index += 1;

      if (next === undefined) {
        throw new Error("no scripted response");
      }

      return next();
    },
  };
}

function params(
  query: Parameters<typeof searchRequestFor>[0],
): URLSearchParams {
  return searchRequestFor(query).params;
}

describe("the FreeHire search query (§7.1)", () => {
  test("sends the families we can fill and ATS-sourced rows only", () => {
    const built = params({});

    expect(built.get("source")).toBe(FREEHIRE_SOURCES.join(","));
    expect(built.get("source_type")).toBe(FREEHIRE_SOURCE_TYPES);
    expect(FREEHIRE_SOURCE_TYPES).toBe("ats,company");
  });

  test("orders by creation and pages by offset, with no work mode by default", () => {
    const built = params({ limit: 100, offset: 300 });

    expect(built.get("sort")).toBe("created_at");
    expect(built.get("order")).toBe("desc");
    expect(built.get("limit")).toBe("100");
    expect(built.get("offset")).toBe("300");
    expect(built.get("work_mode")).toBeNull();
  });

  test("sends a work mode only when the query asks for one", () => {
    const built = params({ workModes: ["remote"] });

    expect(built.get("work_mode")).toBe("remote");
  });

  test("joins every facet with commas, so one request carries them all", () => {
    const built = params({
      categories: ["backend", "fullstack"],
      cities: ["Toronto", "Montreal"],
      countries: ["ca"],
      keywords: ["backend", "software engineer"],
      metros: ["Toronto (CA)"],
      regions: ["north_america"],
    });

    expect(built.get("category")).toBe("backend,fullstack");
    expect(built.get("countries")).toBe("ca");
    expect(built.get("cities")).toBe("Toronto,Montreal");
    expect(built.get("metros")).toBe("Toronto (CA)");
    expect(built.get("regions")).toBe("north_america");
    expect(built.get("q")).toBe("backend software engineer");
    expect(built.get("q_fields")).toBe("title");
  });

  test("narrows the source facet to the families asked for", () => {
    const built = params({ families: ["greenhouse", "lever"] });

    expect(built.get("source")).toBe("greenhouse,lever");
  });

  test("refuses a page past FreeHire's 10,000 ceiling without sending it", () => {
    expect(searchRequestFor({ limit: 100, offset: 9900 })).toMatchObject({
      exhausted: false,
    });
    expect(searchRequestFor({ limit: 100, offset: 9950 })).toEqual({
      exhausted: true,
      params: new URLSearchParams(),
    });
    expect(searchRequestFor({ limit: 50, offset: 9950 }).exhausted).toBe(false);
    expect(searchRequestFor({ limit: 50, offset: 9960 }).exhausted).toBe(true);
    expect(FREEHIRE_MAX_OFFSET).toBe(10_000);
  });
});

describe("the FreeHire client", () => {
  test("names the app in every request and parses a search page", async () => {
    const scripted = scriptedFetch([
      () => jsonResponse(fixture("search-page.json")),
    ]);

    const source = createFreehireJobSource({
      fetchImpl: scripted.fetchImpl,
      sleep: noSleep,
    });

    const page = await source.search({ categories: ["backend"] });

    expect(page.jobs).toHaveLength(3);
    expect(page.total).toBe(3);
    expect(page.exhausted).toBe(false);
    expect(page.jobs[0]?.title).toBe("Senior Backend Engineer");
    expect(page.jobs[0]?.work_mode).toBe("remote");
    expect(page.jobs[2]?.work_mode).toBeNull();
    expect(page.jobs[2]?.enrichment?.category).toBe("healthcare");

    const [call] = scripted.calls;

    expect(call?.url).toStartWith("https://freehire.me/api/v1/jobs/search?");
    expect(new Headers(call?.init?.headers).get("user-agent")).toBe(
      `Overture/${OVERTURE_VERSION}`,
    );
    expect(new Headers(call?.init?.headers).get("accept")).toBe(
      "application/json",
    );
  });

  test("reports the facets FreeHire ignored instead of pretending they applied", async () => {
    const body = JSON.stringify({
      data: [],
      meta: {
        total: 0,
        ignored_params: [{ param: "cities" }],
        ignored_values: { regions: ["europe"] },
      },
    });

    const source = createFreehireJobSource({
      fetchImpl: scriptedFetch([() => jsonResponse(body)]).fetchImpl,
      sleep: noSleep,
    });

    const page = await source.search({
      cities: ["Nowhere"],
      regions: ["europe"],
    });

    expect(page.ignored.params).toEqual(["cities"]);
    expect(page.ignored.values).toEqual([
      { param: "regions", values: ["europe"] },
    ]);
  });

  test("paces requests to at most two a second", async () => {
    const sleeps: number[] = [];
    let now = 1000;

    const source = createFreehireJobSource({
      clock: { now: () => now },
      fetchImpl: scriptedFetch([
        () => jsonResponse(fixture("search-page.json")),
        () => jsonResponse(fixture("search-page.json")),
        () => jsonResponse(fixture("search-page.json")),
      ]).fetchImpl,
      sleep: async (ms) => {
        await Promise.resolve();

        sleeps.push(ms);
        now += ms;
      },
    });

    await source.search({});
    await source.search({});
    await source.search({});

    expect(sleeps).toEqual([500, 500]);
  });

  test("waits for Retry-After on 429 and backs off on 5xx", async () => {
    const sleeps: number[] = [];
    let now = 10_000;

    const source = createFreehireJobSource({
      baseDelayMs: 400,
      clock: { now: () => now },
      fetchImpl: scriptedFetch([
        () =>
          new Response("slow down", {
            headers: { "retry-after": "2" },
            status: 429,
          }),
        () => new Response("boom", { status: 503 }),
        () => new Response("boom again", { status: 502 }),
        () => jsonResponse(fixture("search-page.json")),
      ]).fetchImpl,
      sleep: async (ms) => {
        await Promise.resolve();

        sleeps.push(ms);
        now += ms;
      },
    });

    const page = await source.search({});

    expect(page.jobs).toHaveLength(3);
    expect(sleeps).toEqual([2000, 800, 1600]);
  });

  test("gives up on a 404 with the status, without retrying", async () => {
    const scripted = scriptedFetch([
      () => new Response("gone", { status: 404 }),
    ]);

    const source = createFreehireJobSource({
      fetchImpl: scripted.fetchImpl,
      sleep: noSleep,
    });

    let failure: JobSourceError | null = null;

    try {
      await source.search({});
    } catch (error) {
      failure = error instanceof JobSourceError ? error : null;
    }

    expect(failure?.status).toBe(404);
    expect(scripted.calls).toHaveLength(1);
  });

  test("reads a change feed without turning a change into a state change", async () => {
    const scripted = scriptedFetch([
      () => jsonResponse(fixture("changes-page.json")),
    ]);

    const source = createFreehireJobSource({
      fetchImpl: scripted.fetchImpl,
      sleep: noSleep,
    });

    const page = await source.changes({
      since: Date.parse("2026-11-30T00:00:00Z"),
    });

    expect(page.changes.map((change) => change.kind)).toEqual([
      "closed",
      "reopened",
      "opened",
    ]);
    expect(page.changes[0]?.publicSlug).toBe(
      "senior-backend-engineer-northwind-labs-r4k2m8",
    );
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBe("djE6Mzg3OTYxMjY4OToxMDU2OTY2MA");
    expect(scripted.calls[0]?.url).toContain(
      "since=2026-11-30T00%3A00%3A00.000Z",
    );
  });

  test("passes a cursor through unchanged", async () => {
    const scripted = scriptedFetch([
      () => jsonResponse(fixture("changes-page.json")),
    ]);

    const source = createFreehireJobSource({
      fetchImpl: scripted.fetchImpl,
      sleep: noSleep,
    });

    await source.changes({ cursor: "abc" });

    expect(scripted.calls[0]?.url).toContain("cursor=abc");
    expect(scripted.calls[0]?.url).not.toContain("since=");
  });

  test("reads one posting, and answers null for a deleted one", async () => {
    const body = z
      .object({ data: z.array(z.unknown()) })
      .parse(JSON.parse(fixture("search-page.json")));

    const scripted = scriptedFetch([
      () => jsonResponse(JSON.stringify({ data: body.data[0] })),
      () => new Response("gone", { status: 404 }),
    ]);

    const source = createFreehireJobSource({
      fetchImpl: scripted.fetchImpl,
      sleep: noSleep,
    });

    const job = await source.getJob(
      "senior-backend-engineer-northwind-labs-r4k2m8",
    );

    expect(job?.company).toBe("Northwind Labs");
    expect(await source.getJob("missing")).toBeNull();
  });
});

describe("the desktop User-Agent", () => {
  test("matches the package version", () => {
    const manifest = z
      .object({ version: z.string() })
      .parse(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));

    expect(OVERTURE_VERSION).toBe(manifest.version);
    expect(overtureUserAgent()).toBe(`Overture/${manifest.version}`);
    expect(overtureUserAgent("9.9.9")).toBe("Overture/9.9.9");
  });
});

describe("the FreeHire record schema is forward-compatible", () => {
  test("keeps parsing when FreeHire adds a field", () => {
    const payload = FreehireJobPayloadSchema.parse({
      company: "Example",
      external_id: "acme:1",
      public_slug: "a-posting",
      source: "greenhouse",
      title: "A role",
      a_field_freehire_added_later: { nested: true },
    });

    expect(normaliseFreehireJob(payload).company).toBe("Example");
  });
});
