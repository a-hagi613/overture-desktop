/**
 * The family registry prep reads through (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Every family whose bundle shipped must be readable by the one reader prep is given: a job that reached
 * `discovered` for a shipped family is a reader miss, not a family whose milestone has not landed. These tests
 * pin the registry seam with PII-free fixtures; no request leaves the machine.
 */

import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Ats } from "@overture/shared/ats";
import {
  createBrowserFormReader,
  createEngineFormReaders,
} from "@overture/engine/ats/readers";
import { portalQuestionsRead } from "@overture/engine/ats/portal/reader";
import type { FormFetcher } from "@overture/engine/ats/portal/questions";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

function fixture(path: string) {
  return readFileSync(join(FIXTURES, path), "utf8");
}

/**
 * A fetcher that answers from a URL map and fails every other request, like the live board boundary.
 *
 * @param routes The URL patterns and the fixture body each answers with.
 * @returns The HTTP function prep uses.
 */
function fetcherFor(
  routes: readonly (readonly [RegExp, string])[],
): FormFetcher {
  return async (url) => {
    const route = routes.find(([pattern]) => pattern.test(url));

    return await Promise.resolve(
      route === undefined
        ? { body: "not found", status: 404, url }
        : { body: route[1], status: 200, url },
    );
  };
}

/** Every family with an HTTP reader wired into prep. */
const READABLE_FAMILIES: readonly Ats[] = [
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "smartrecruiters",
  "teamtailor",
  "recruitee",
  "personio",
  "bamboohr",
  "breezy",
  "jazzhr",
  "pinpoint",
  "jobvite",
  "manatal",
  "careerplug",
  "zoho_recruit",
  "hireology",
  "softgarden",
  "join_com",
  "hiringthing",
  "paylocity",
  "isolved_hire",
  "applicantpro",
  "catsone",
  "onlyfy",
  "herp",
];

describe("§7.3 the reader registry covers every shipped family", () => {
  test("supports every family whose HTTP reader exists", () => {
    const reader = createEngineFormReaders();

    const misses = READABLE_FAMILIES.filter(
      (ats) => reader.supports?.(ats) !== true,
    );

    expect(misses).toEqual([]);
  });

  test("leaves a family that needs an account step for the submit flow", () => {
    const reader = createEngineFormReaders();

    expect(reader.supports?.("workday")).toBe(false);
    expect(reader.supports?.("successfactors")).toBe(false);
  });

  test("reads Lever's apply page from the board token and posting id", async () => {
    const reader = createEngineFormReaders({
      fetcher: fetcherFor([
        [
          /jobs\.lever\.co\/sampleco\/lever-1001\/apply/u,
          fixture("lever/standard.html"),
        ],
      ]),
    });

    const read = await reader.read({
      ats: "lever",
      postingId: "lever-1001",
      tenant: "sampleco",
      url: "https://jobs.lever.co/sampleco/lever-1001",
    });

    expect(read.kind).toBe("questions");
    expect(
      read.kind === "questions" ? read.plan.fields.length : 0,
    ).toBeGreaterThan(5);
  });

  test("reads Ashby's GraphQL form from the board token and posting id", async () => {
    const reader = createEngineFormReaders({
      fetcher: fetcherFor([[/non-user-graphql/u, fixture("ashby/form.json")]]),
    });

    const read = await reader.read({
      ats: "ashby",
      postingId: "2001",
      tenant: "sampleco",
      url: "https://jobs.ashbyhq.com/sampleco/2001",
    });

    expect(read.kind).toBe("questions");
    expect(
      read.kind === "questions" ? read.plan.fields.length : 0,
    ).toBeGreaterThan(5);
  });

  test("reads a hosted board's form from its posting URL", async () => {
    const reader = createEngineFormReaders({
      fetcher: fetcherFor([
        [/careerplug\.com\/jobs\/101/u, fixture("careerplug/apply.html")],
      ]),
    });

    const read = await reader.read({
      ats: "careerplug",
      postingId: "101",
      tenant: "sampleco",
      url: "https://sampleco.careerplug.com/jobs/101/apps/new",
    });

    expect(read.kind).toBe("questions");
    expect(
      read.kind === "questions" ? read.plan.fields.length : 0,
    ).toBeGreaterThan(3);
  });

  test("reads Manatal's page and its JSON form API", async () => {
    const reader = createEngineFormReaders({
      fetcher: fetcherFor([
        [
          /careers-page\.com\/sampleco\/job\/4611702/u,
          fixture("manatal/apply.html"),
        ],
        [/api\/v1\.0\/jobs/u, fixture("manatal/application-form.json")],
      ]),
    });

    const read = await reader.read({
      ats: "manatal",
      postingId: "4611702",
      tenant: "sampleco",
      url: "https://www.careers-page.com/sampleco/job/4611702",
    });

    expect(read.kind).toBe("questions");
    expect(
      read.kind === "questions" ? read.plan.fields.length : 0,
    ).toBeGreaterThan(3);
  });

  test("falls back to the apply browser when HTTP cannot see the form", async () => {
    const opened: string[] = [];

    const reader = createEngineFormReaders({
      browser: {
        read: async ({ url }) => {
          opened.push(url);

          return await Promise.resolve(
            portalQuestionsRead(
              [
                {
                  fieldName: "name",
                  fieldType: "text",
                  label: "Name",
                  options: [],
                  required: true,
                },
              ],
              "browser",
            ),
          );
        },
      },
      fetcher: fetcherFor([]),
    });

    const read = await reader.read({
      ats: "herp",
      postingId: "1",
      tenant: "acme",
      url: "https://herp.careers/v1/acme/1",
    });

    expect(read.kind).toBe("questions");
    expect(opened).toEqual(["https://herp.careers/v1/acme/1"]);
  });

  test("the browser read accepts a family with a selector and still needs its URL", async () => {
    let opened = 0;

    const browser = createBrowserFormReader(
      async () => {
        opened += 1;

        return await Promise.reject(new Error("no page is needed"));
      },
      { selectorFor: (ats) => (ats === "herp" ? "form" : null) },
    );

    const read = await browser.read({ ats: "herp", url: "" });

    expect(read.kind).toBe("unavailable");
    expect(read.kind === "unavailable" ? read.detail : "").toContain(
      "needs the posting URL",
    );
    expect(opened).toBe(0);
  });

  test("reports a missing URL instead of an empty form", async () => {
    const reader = createEngineFormReaders();

    const read = await reader.read({
      ats: "careerplug",
      postingId: "101",
      tenant: "sampleco",
    });

    expect(read.kind).toBe("unavailable");
  });
});
