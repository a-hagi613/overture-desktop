/**
 * Prep's apply-browser read makes a card for the client-rendered and session-gated families
 * (`docs/SPEC.md` §7.3, §8 step 2; issue #156).
 *
 * Rippling and Gem render their form with JavaScript, and Workday and SuccessFactors serve theirs only inside the
 * tenant's candidate session. This suite starts each family's PII-free fixture board, runs the real prep pipeline
 * over the real Camoufox driver with no AI client, and proves each family becomes a `ready` card. The two
 * session-gated families are also proved to stop at the tenant's account page: the job stays `discovered`, the
 * reason is logged and counted on Health, and no account is ever created.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Ats } from "@overture/shared/ats";

import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import {
  createBrowserFormReader,
  createEngineFormReaders,
} from "@overture/engine/ats/readers";
import { readGemQuestions } from "@overture/engine/ats/gem/reader";
import { upsertFact } from "@overture/engine/core/facts";
import { createPrepService } from "@overture/engine/prep/prep-service";

import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import {
  FIXTURE_PAGES,
  startBundleFixtureBoard,
} from "./bundle-b-fixture-server.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";
import { startSuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";
import type { SuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";
import { startWorkdayFixtureTenant } from "./workday-fixture-server.ts";
import type { WorkdayFixtureTenant } from "./workday-fixture-server.ts";

setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

const harnesses: EngineHarness[] = [];

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

/**
 * Saves the facts a fixture form can answer without any model call.
 *
 * @param engine The migrated harness to save them into.
 */
function saveFacts(engine: EngineHarness): void {
  const facts = [
    { key: "legal_name", value: "Alex Example" },
    { key: "email", value: "alex@example.test" },
  ];

  for (const fact of facts) {
    upsertFact(
      { clock: engine.clock, database: engine.database, vault: engine.vault },
      {
        at: engine.clock.now().toISOString(),
        key: fact.key,
        source: "user",
        value: fact.value,
      },
    );
  }
}

describeBrowser("prep reads the apply browser", () => {
  let driver!: CamoufoxDriver;
  let profileDir!: string;
  let rippling!: BundleFixtureBoard;
  let gem!: BundleFixtureBoard;
  let workday!: WorkdayFixtureTenant;
  let successfactors!: SuccessFactorsFixtureSite;

  beforeAll(async () => {
    profileDir = mkdtempSync(join(tmpdir(), "overture-apply-browser-"));
    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });

    rippling = await startBundleFixtureBoard("rippling");
    gem = await startBundleFixtureBoard("gem");
    workday = await startWorkdayFixtureTenant();
    successfactors = await startSuccessFactorsFixtureSite();
  });

  afterAll(async () => {
    await driver.close();
    await rippling.close();
    await gem.close();
    await workday.close();
    await successfactors.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  interface Case {
    ats: Ats;
    /** Built when the test runs: the fixture servers only answer once `beforeAll` has started them. */
    url: () => string;
    /** The fixture page carries an application form, so prep must build a card. */
    card: boolean;
  }

  const cases: readonly Case[] = [
    {
      ats: "rippling",
      card: true,
      url: () => `${rippling.url}${FIXTURE_PAGES.rippling.apply}`,
    },
    {
      ats: "gem",
      card: true,
      url: () => `${gem.url}${FIXTURE_PAGES.gem.apply}`,
    },
    {
      ats: "workday",
      card: true,
      url: () => `${workday.url}/apply/application`,
    },
    {
      ats: "workday",
      card: false,
      url: () => `${workday.url}/apply/account`,
    },
    {
      ats: "successfactors",
      card: true,
      url: () => `${successfactors.url}/apply/application`,
    },
    {
      ats: "successfactors",
      card: false,
      url: () => `${successfactors.url}/apply/account`,
    },
  ];

  /**
   * Declares one fixture case as a test; kept out of the loop so the closure captures nothing mutable.
   *
   * @param scenario The family, its fixture URL and whether that page carries the form.
   */
  const declareCase = (scenario: Case): void => {
    const label = `${scenario.ats} ${scenario.card ? "application form" : "account page"}`;

    test(`${label} builds ${scenario.card ? "a ready card" : "no card"} with no AI call`, async () => {
      const engine = createHarness();

      const seeded = engine.seed({
        applyUrl: scenario.url(),
        ats: scenario.ats,
        state: "discovered",
      });

      const logged: string[] = [];

      harnesses.push(engine);

      const prep = createPrepService({
        ai: null,
        applications: engine.applications,
        clock: engine.clock,
        database: engine.database,
        health: engine.health,
        logger: {
          info: (event) => {
            logged.push(event);
          },
        },
        reader: createEngineFormReaders({
          browser: createBrowserFormReader(
            async (url) => await driver.open(url),
          ),
        }),
        send: async (url, init) => await fetch(url, init),
        store: engine.store,
        vault: engine.vault,
      });

      saveFacts(engine);

      const result = await prep.prepare(seeded.applicationId);
      const detail = engine.applications.detail(seeded.applicationId);

      if (scenario.card) {
        expect(result).toBe("ready");
        expect(detail.state).toBe("ready");
        expect(detail.answers.length).toBeGreaterThan(0);
        expect(logged.includes("prep.signin_required")).toBe(false);
      } else {
        expect(result).toBe("skipped");
        expect(detail.state).toBe("discovered");
        expect(detail.answers).toEqual([]);
        expect(logged).toContain("prep.signin_required");
        expect(engine.health.snapshot().signInRequiredByAts[scenario.ats]).toBe(
          1,
        );
      }
    });
  };

  for (const scenario of cases) {
    declareCase(scenario);
  }

  test("wait for a Gem job page that hydrates its guest-apply control late", async () => {
    const page = await driver.open("about:blank");

    // A live Gem posting is a React page: the controls arrive after `domcontentloaded`. This stand-in renders the
    // guest-apply button late and opens a one-field application modal when it is clicked.
    await page.setContent(`
      <div id="root"></div>
      <script>
        setTimeout(() => {
          const root = document.querySelector("#root");
          const button = document.createElement("button");
          button.textContent = "Apply without saving";
          button.addEventListener("click", () => {
            const form = document.createElement("div");
            form.className = "formContainer-late";
            form.innerHTML = '<div class="flex-1"><label><span class="bodyImportant-1">First name</span><input /></label></div>';
            root.append(form);
          });
          root.append(button);
        }, 600);
      </script>
    `);

    const questions = await readGemQuestions(page);

    expect(questions.map((question) => question.label)).toEqual(["First name"]);
  });

  test("no fixture family ever submits anything", () => {
    expect(workday.state.submissions).toBe(0);
    expect(successfactors.state.submissions).toBe(0);
    expect(rippling.state.submissions).toBe(0);
    expect(gem.state.submissions).toBe(0);
  });
});
