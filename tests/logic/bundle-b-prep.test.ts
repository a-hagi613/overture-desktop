/**
 * From a real board's posting URL to a review card, for every bundle B family (`docs/SPEC.md` §7.3, §8).
 *
 * A search result stores the employer's posting URL, and these seven boards serve their form there rather than
 * behind a board token and posting id. This suite pins the URL seam: prep reads each family's fixture board over
 * its own URL shape, maps the card's answers from saved facts with a stubbed mapper (so no AI call happens), and
 * stores it as `ready`. The same read is repeated to prove the form's signature is computed and the second read
 * recognises the unchanged form from the plan cache.
 *
 * Rippling and Gem render their form with JavaScript, so their read needs the browser (§8 step 2); the stub here
 * returns exactly the controls their Camoufox fixture suites read, and no browser or fill runs in this suite.
 */

import { afterEach, describe, expect, test } from "bun:test";

import type { Ats } from "@overture/shared/ats";
import {
  createBrowserFormReader,
  createEngineFormReaders,
} from "@overture/engine/ats/readers";
import { portalQuestionsRead } from "@overture/engine/ats/portal/reader";
import { upsertFact } from "@overture/engine/core/facts";
import { readFormWithCache } from "@overture/engine/prep/form-read";
import type { MapperQuestion } from "@overture/engine/prep/answer-plan";
import { memoryPlanCache } from "@overture/engine/prep/plan-cache";
import { createPrepService } from "@overture/engine/prep/prep-service";
import type { HttpSend } from "@overture/engine/prep/http";

import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";
import type { BundleFixtureFamily } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  FIXTURE_RENDERED_QUESTIONS,
  fixtureFetcher,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";

const harnesses: EngineHarness[] = [];

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

interface FamilyCase {
  ats: Ats;
  fixture: BundleFixtureFamily;
  /** How many controls prep reads from the fixture's standard apply page. */
  fields: number;
}

/** The seven bundle B families, with the field count their apply fixture publishes. */
const FAMILIES: readonly FamilyCase[] = [
  { ats: "bamboohr", fields: 15, fixture: "bamboohr" },
  { ats: "breezy", fields: 8, fixture: "breezy" },
  { ats: "jazzhr", fields: 9, fixture: "jazzhr" },
  { ats: "pinpoint", fields: 8, fixture: "pinpoint" },
  { ats: "rippling", fields: 10, fixture: "rippling" },
  { ats: "gem", fields: 8, fixture: "gem" },
  { ats: "jobvite", fields: 11, fixture: "jobvite" },
];

const livePage: HttpSend = async (url, init) => await fetch(url, init);

function browserReadFromFixture(family: BundleFixtureFamily) {
  if (family !== "rippling" && family !== "gem") {
    return null;
  }

  const questions = FIXTURE_RENDERED_QUESTIONS[family];

  return {
    read: async () =>
      await Promise.resolve(portalQuestionsRead(questions, "browser")),
  };
}

/**
 * The mapper prep gets instead of a model: it records the batch it was asked and answers nothing.
 * @returns The stub mapper and the questions it was asked.
 */
function stubMapper() {
  const calls: MapperQuestion[][] = [];

  return {
    calls,
    map: async (questions: readonly MapperQuestion[]) => {
      calls.push([...questions]);

      return await Promise.resolve(new Map());
    },
  };
}

function saveFact(engine: EngineHarness, key: string, value: string): void {
  upsertFact(
    { clock: engine.clock, database: engine.database, vault: engine.vault },
    { at: engine.clock.now().toISOString(), key, source: "user", value },
  );
}

function saveFacts(engine: EngineHarness): void {
  saveFact(engine, "legal_name", "Ada Lovelace");
  saveFact(engine, "email", "ada@example.test");
  saveFact(engine, "phone", "+1 555 0100");
  saveFact(engine, "current_country", "Canada");
}

describe("§8 prep from a bundle B posting URL", () => {
  for (const family of FAMILIES) {
    test(`${family.ats} becomes a ready card with mapped answers and no AI call`, async () => {
      const engine = createHarness();
      const board = await startBundleFixtureBoard(family.fixture);

      harnesses.push(engine);

      saveFacts(engine);

      const applicationUrl = `${board.url}${FIXTURE_PAGES[family.fixture].apply}`;

      const seeded = engine.seed({
        applyUrl: applicationUrl,
        ats: family.ats,
        state: "discovered",
      });

      const mapper = stubMapper();

      const prep = createPrepService({
        ai: null,
        applications: engine.applications,
        clock: engine.clock,
        database: engine.database,
        mapper,
        reader: createEngineFormReaders({
          browser: browserReadFromFixture(family.fixture),
        }),
        send: livePage,
        store: engine.store,
        vault: engine.vault,
      });

      try {
        expect(await prep.prepare(seeded.applicationId)).toBe("ready");
      } finally {
        await board.close();
      }

      const detail = engine.applications.detail(seeded.applicationId);

      expect(detail.state).toBe("ready");

      const answers = new Map(
        detail.answers.map((answer) => [answer.label, answer.value]),
      );

      expect(answers.get("Email") ?? answers.get("Email Address")).toBe(
        "ada@example.test",
      );
      expect(answers.get("First Name") ?? answers.get("First name")).toBe(
        "Ada",
      );
      expect(answers.get("Last Name") ?? answers.get("Last name")).toBe(
        "Lovelace",
      );

      // The mapper was the only model-shaped call, and prep never had an AI client.
      expect(mapper.calls.length).toBeLessThanOrEqual(1);
    });
  }
});

describe("§7.3 a family the reader cannot read", () => {
  test("is skipped even when an application row already exists", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ ats: "workday", state: "discovered" });

    harnesses.push(engine);

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: createEngineFormReaders(),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("skipped");
    expect(engine.applications.detail(seeded.applicationId).state).toBe(
      "discovered",
    );
  });

  test("the discovery queue never claims it", async () => {
    const engine = createHarness();
    engine.seedJob({ ats: "workday" });

    harnesses.push(engine);

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: createEngineFormReaders(),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepareNext()).toBe("skipped");
    expect(engine.applications.list()).toHaveLength(0);
  });
});

describe("§8 step 2 the URL read and its form signature", () => {
  for (const family of FAMILIES) {
    test(`${family.ats} reads ${String(family.fields)} fields and recognises the unchanged form`, async () => {
      const board = await startBundleFixtureBoard(family.fixture);

      try {
        const request = {
          ats: family.ats,
          postingId: "101",
          tenant: "sampleco",
          url: `${board.url}${FIXTURE_PAGES[family.fixture].apply}`,
        };

        const reader = createEngineFormReaders({
          browser: browserReadFromFixture(family.fixture),
          fetcher: fixtureFetcher(family.fixture),
        });

        const store = memoryPlanCache();
        const first = await readFormWithCache(reader, store, request);
        const second = await readFormWithCache(reader, store, request);

        expect(first.kind).toBe("questions");

        if (first.kind !== "questions" || second.kind !== "questions") {
          throw new Error(`${family.ats} did not answer with a form`);
        }

        expect(first.plan.fields).toHaveLength(family.fields);
        expect(first.plan.readPath).toBe(
          family.fixture === "rippling" || family.fixture === "gem"
            ? "browser"
            : "ats_http_reader",
        );
        expect(first.cached).toBe(false);
        expect(first.signature).toMatch(/^[0-9a-f]{64}$/u);

        // The form did not change, so the second read is the same plan and the diff is empty.
        expect(second.cached).toBe(true);
        expect(second.signature).toBe(first.signature);
        expect(second.plan.fields).toEqual(first.plan.fields);
      } finally {
        await board.close();
      }
    });
  }

  test("a read without the posting URL is unavailable, never an empty form", async () => {
    const reader = createEngineFormReaders();

    const reads = await Promise.all(
      FAMILIES.map(
        async (family) =>
          await reader.read({
            ats: family.ats,
            postingId: "101",
            tenant: "sampleco",
          }),
      ),
    );

    expect(reads.map((read) => read.kind)).toEqual(
      FAMILIES.map(() => "unavailable"),
    );
  });

  test("the browser read refuses a family whose form it does not render", async () => {
    let opened = 0;

    const browser = createBrowserFormReader(async () => {
      opened += 1;

      return await Promise.reject(new Error("no page is needed"));
    });

    const read = await browser.read({
      ats: "bamboohr",
      url: "https://sampleco.bamboohr.com/careers/101",
    });

    expect(read.kind).toBe("unavailable");
    expect(opened).toBe(0);
  });

  test("the engine does not prep a client-rendered board without a browser read", () => {
    const reader = createEngineFormReaders();

    const browser = createBrowserFormReader(
      async () =>
        await Promise.reject(new Error("this stub never opens a page")),
    );

    expect(reader.supports?.("bamboohr")).toBe(true);
    expect(reader.supports?.("rippling")).toBe(false);
    expect(reader.supports?.("gem")).toBe(false);

    const withBrowser = createEngineFormReaders({ browser });

    expect(withBrowser.supports?.("rippling")).toBe(true);
    expect(withBrowser.supports?.("gem")).toBe(true);
  });
});
