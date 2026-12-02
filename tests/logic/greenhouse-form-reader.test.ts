import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createGreenhouseFormReader } from "@overture/engine/ats/greenhouse/form-reader";
import {
  greenhouseHostedFields,
  parseJsonValue,
} from "@overture/engine/ats/greenhouse/reader";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures", "greenhouse");

const questions = parseJsonValue(
  readFileSync(join(FIXTURES, "questions.json"), "utf8"),
);

const hostedPage = readFileSync(join(FIXTURES, "embed-standard.html"), "utf8");

const questionsFetcher = async () =>
  await Promise.resolve({ json: questions, status: 200 });

const pageFetcher = async () =>
  await Promise.resolve({ status: 200, text: hostedPage });

const employerPosting = async () =>
  await Promise.resolve({
    json: {
      absolute_url:
        "https://example.test/company/careers/job?gh_jid=7006005001",
      id: "7006005001",
      questions: [
        {
          fields: [{ name: "first_name", type: "input_text", values: [] }],
          label: "First Name",
          required: true,
        },
      ],
    },
    status: 200,
  });

const failingPage = async () => {
  await Promise.resolve();

  throw new Error("offline");
};

/**
 * §8 step 2 / §10.4: the questions API does not describe the location picker every live board renders, so the
 * plan must learn it from the hosted page or the pre-submit diff blocks every real form.
 */
describe("Greenhouse hosted page fields", () => {
  test("reads the required location picker the questions API omits", () => {
    expect(greenhouseHostedFields(hostedPage)).toEqual([
      {
        fieldName: "candidate-location",
        fieldType: "select",
        label: "Location (City)",
        required: true,
      },
    ]);
  });

  test("reads an older board's single location box", () => {
    const html =
      '<label for="location" class="label">Location<span aria-hidden="true">*</span></label><input id="location" type="text" aria-required="true" />';

    expect(greenhouseHostedFields(html)).toEqual([
      {
        fieldName: "location",
        fieldType: "text",
        label: "Location",
        required: true,
      },
    ]);
  });

  test("finds no location control on a page that has none", () => {
    expect(greenhouseHostedFields("<html><body></body></html>")).toEqual([]);
  });
});

describe("Greenhouse form reader", () => {
  test("adds the hosted location field after the candidate's details", async () => {
    const reader = createGreenhouseFormReader(
      questionsFetcher,
      "https://api.test",
      pageFetcher,
    );

    const read = await reader.read({
      postingId: "7006005001",
      tenant: "sampleco",
    });

    if (read.kind !== "questions") {
      throw new Error("the fixture form was not read");
    }

    const names = read.plan.fields.map((field) => field.fieldName);

    const location = read.plan.fields.find(
      (field) => field.fieldName === "candidate-location",
    );

    expect(names.indexOf("candidate-location")).toBe(
      names.indexOf("phone") + 1,
    );
    expect(location).toMatchObject({
      fieldType: "select",
      label: "Location (City)",
      options: [],
      required: true,
    });
  });

  test("keeps the API plan when the hosted page cannot be read", async () => {
    const reader = createGreenhouseFormReader(
      questionsFetcher,
      "https://api.test",
      failingPage,
    );

    const read = await reader.read({
      postingId: "7006005001",
      tenant: "sampleco",
    });

    if (read.kind !== "questions") {
      throw new Error("the fixture form was not read");
    }

    expect(
      read.plan.fields.some(
        (field) => field.fieldName === "candidate-location",
      ),
    ).toBe(false);
    expect(read.plan.fields.length).toBeGreaterThan(0);
  });

  test("uses the public board host when absolute_url is the employer's site", async () => {
    const requested: string[] = [];

    const reader = createGreenhouseFormReader(
      employerPosting,
      "https://api.test",
      async (url) => {
        requested.push(url);

        return await Promise.resolve({ status: 200, text: hostedPage });
      },
    );

    const read = await reader.read({
      postingId: "7006005001",
      tenant: "sampleco",
    });

    expect(requested[0]).toBe(
      "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001",
    );
    expect(
      read.kind === "questions" &&
        read.plan.fields.some(
          (field) => field.fieldName === "candidate-location",
        ),
    ).toBe(true);
  });

  test("reads the hosted page from the posting's own host", async () => {
    const requested: string[] = [];

    const reader = createGreenhouseFormReader(
      questionsFetcher,
      "https://api.test",
      async (url) => {
        requested.push(url);

        return await Promise.resolve({ status: 200, text: hostedPage });
      },
    );

    await reader.read({ postingId: "7006005001", tenant: "sampleco" });

    expect(requested).toEqual([
      "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001",
    ]);
  });
});
