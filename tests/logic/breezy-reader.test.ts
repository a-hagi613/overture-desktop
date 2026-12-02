import { describe, expect, test } from "bun:test";

import {
  breezyApplyUrl,
  fetchBreezyForm,
  readBreezyFormHtml,
} from "@overture/engine/ats/breezy/reader";

import {
  fixtureFetcher,
  fixtureResponse,
  missingFetcher,
} from "./bundle-b-fixture-server.ts";

const APPLY = "http://127.0.0.1/p/101-sample-feature-analyst/apply";

describe("§8 step 2 Breezy portal-data reader", () => {
  test("reads each questionnaire item with its type, options and required flag", async () => {
    const page = await fixtureFetcher("breezy")(APPLY);
    const read = readBreezyFormHtml(page.body);

    expect(read?.path).toBe("breezy_json");
    expect(read?.formLoaded).toBe(true);
    expect(read?.unhandled).toEqual([]);
    expect(read?.questions).toEqual([
      {
        fieldName: "5f0ad0d4c1a2b3",
        fieldType: "text",
        label: "First Name",
        options: [],
        required: true,
      },
      {
        fieldName: "5f0ad0d4c1a2c4",
        fieldType: "text",
        label: "Last Name",
        options: [],
        required: true,
      },
      {
        fieldName: "5f0ad0d4c1a2d5",
        fieldType: "email",
        label: "Email",
        options: [],
        required: true,
      },
      {
        fieldName: "8cb2cdf5b5e901",
        fieldType: "select",
        label: "Are you currently located in the sample area?",
        options: ["Yes", "No"],
        required: true,
      },
      {
        fieldName: "b8c4719e8d1501",
        fieldType: "radio",
        label: "Are you able to work from the office?",
        options: ["Yes", "No"],
        required: false,
      },
      {
        fieldName: "d0cd5b667ddc01",
        fieldType: "text",
        label: "Link to your website or portfolio",
        options: [],
        required: false,
      },
      {
        fieldName: "a1b2c3d4e5f601",
        fieldType: "textarea",
        label: "Anything else we should know?",
        options: [],
        required: false,
      },
      {
        fieldName: "b7a1d5b1c20101",
        fieldType: "file",
        label: "Resume",
        options: [],
        required: true,
      },
    ]);
  });

  test("reads the live React form's base controls and section question names", async () => {
    const page = await fixtureFetcher("breezy")(
      "http://127.0.0.1/p/105-sample-live-analyst/apply",
    );

    const read = readBreezyFormHtml(page.body);

    expect(read?.questions.slice(0, 8)).toEqual([
      {
        fieldName: "cName",
        fieldType: "text",
        label: "Full Name",
        options: [],
        required: true,
      },
      {
        fieldName: "cEmail",
        fieldType: "email",
        label: "Email Address",
        options: [],
        required: true,
      },
      {
        fieldName: "cPhoneNumber",
        fieldType: "phone",
        label: "Phone Number",
        options: [],
        required: false,
      },
      {
        fieldName: "cAddress",
        fieldType: "text",
        label: "Address",
        options: [],
        required: false,
      },
      {
        fieldName: "cLocation",
        fieldType: "select",
        label: "Which location are you applying for",
        options: ["Sampleville, ON", "Exampletown, QC"],
        required: true,
      },
      {
        fieldName: "cSummary",
        fieldType: "textarea",
        label: "Experience Summary",
        options: [],
        required: false,
      },
      {
        fieldName: "cCoverLetter",
        fieldType: "textarea",
        label: "Cover Letter",
        options: [],
        required: false,
      },
      {
        fieldName: "cResume",
        fieldType: "file",
        label: "Resume",
        options: [],
        required: true,
      },
    ]);

    expect(
      read?.questions.slice(8).map((question) => question.fieldName),
    ).toEqual([
      "section_1723655814799_question_0",
      "section_1723655814799_question_1",
      "section_1723655814799_question_2",
      "section_1723655814799_question_3",
      "section_1723655814799_question_4",
    ]);
  });

  test("returns null when the page has no readable payload, so prep falls back", () => {
    expect(
      readBreezyFormHtml("<html><body>not a Breezy page</body></html>"),
    ).toBeNull();
    expect(
      readBreezyFormHtml('<script id="portal-data">not json</script>'),
    ).toBeNull();
    expect(
      readBreezyFormHtml(
        '<script id="portal-data">{"data":{"questions":[]}}</script>',
      ),
    ).toBeNull();
  });

  test("records a stable signature and an unsupported item instead of guessing it", async () => {
    const page = await fixtureFetcher("breezy")(APPLY);
    const first = readBreezyFormHtml(page.body);

    expect(first?.formSignature).toMatch(/^[0-9a-f]{16}$/u);
    expect(readBreezyFormHtml(page.body)?.formSignature).toBe(
      first?.formSignature,
    );

    const unsupported = readBreezyFormHtml(
      page.body.replace('"id": "text"', '"id": "signature"'),
    );

    expect(unsupported?.questions.map((question) => question.label)).toContain(
      "Link to your website or portfolio",
    );
    expect(
      readBreezyFormHtml(
        '<script id="portal-data">{"data":{"questions":[{"_id":"1","text":"Sign here","type":{"id":"signature"}}]}}</script>',
      ),
    ).toBeNull();

    const partial = readBreezyFormHtml(
      '<script id="portal-data">{"data":{"questions":[{"_id":"1","text":"Sign here","type":{"id":"signature"}},{"_id":"2","text":"First Name","type":{"id":"text"}}]}}</script>',
    );

    expect(partial?.unhandled).toEqual(["Sign here: signature"]);
    expect(partial?.questions.map((question) => question.fieldName)).toEqual([
      "2",
    ]);
  });
});

describe("§8 step 2 Breezy apply URL and fetch", () => {
  test("turns a posting URL into its apply URL", () => {
    expect(
      breezyApplyUrl("https://sampleco.breezy.hr/p/101-sample-analyst"),
    ).toBe("https://sampleco.breezy.hr/p/101-sample-analyst/apply");
    expect(
      breezyApplyUrl("https://sampleco.breezy.hr/p/101-sample-analyst/apply"),
    ).toBe("https://sampleco.breezy.hr/p/101-sample-analyst/apply");
    expect(breezyApplyUrl("https://sampleco.breezy.hr/about")).toBeNull();
  });

  test("fetches the apply page, not the posting page", async () => {
    const requested: string[] = [];
    const fetcher = fixtureFetcher("breezy");

    const read = await fetchBreezyForm(
      "http://127.0.0.1/p/101-sample-feature-analyst",
      async (url) => {
        requested.push(new URL(url).pathname);

        return await fetcher(url);
      },
    );

    expect(requested).toEqual(["/p/101-sample-feature-analyst/apply"]);
    expect(read?.questions.length).toBe(8);
  });

  test("returns null when the board answers with an error", async () => {
    expect(
      await fetchBreezyForm("http://127.0.0.1/p/999-missing", missingFetcher),
    ).toBeNull();
    expect(
      fixtureResponse("breezy", "http://127.0.0.1/p/999-missing"),
    ).toBeNull();
  });
});
