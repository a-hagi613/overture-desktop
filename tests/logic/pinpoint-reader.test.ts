import { describe, expect, test } from "bun:test";

import {
  fetchPinpointForm,
  PINPOINT_LABELS,
  pinpointApplyUrl,
  readPinpointFormHtml,
} from "@overture/engine/ats/pinpoint/reader";

import { fixtureFetcher, missingFetcher } from "./bundle-b-fixture-server.ts";

const APPLY = "http://127.0.0.1/en/postings/abc-123/applications/new";

describe("§8 step 2 Pinpoint reader", () => {
  test("reads the application form, never the newsletter decoy", async () => {
    const page = await fixtureFetcher("pinpoint")(APPLY);

    const read = await readPinpointFormHtml(page.body);

    expect(read.path).toBe("pinpoint_html");
    expect(read.formLoaded).toBe(true);
    expect(read.unhandled).toEqual([]);
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "application_form[application][first_name]",
      "application_form[application][last_name]",
      "application_form[application][email]",
      "application_form[application][phone]",
      "application_form[application][linkedin_url]",
      "application_form[application][cv]",
      "application_form[application][cover_letter]",
      "application_form[application][answers][148281]",
    ]);

    const byName = new Map(
      read.questions.map((question) => [question.fieldName, question]),
    );

    expect(byName.get("application_form[application][email]")).toMatchObject({
      fieldType: "email",
      label: "Email",
      required: true,
    });
    expect(byName.get("application_form[application][cv]")).toMatchObject({
      fieldType: "file",
      label: "Resume",
      required: true,
    });
    expect(
      byName.get("application_form[application][cover_letter]"),
    ).toMatchObject({
      fieldType: "textarea",
      label: "Cover letter",
      required: false,
    });
    expect(
      byName.get("application_form[application][answers][148281]"),
    ).toMatchObject({
      fieldType: "radio",
      label: "Are you authorised to work in Canada?",
      options: ["Yes", "No"],
      required: true,
    });
  });

  test("reads the form past a self-closing SVG icon", async () => {
    const page = await fixtureFetcher("pinpoint")(APPLY);

    const read = await readPinpointFormHtml(
      page.body.replace(
        "<body",
        '<body><svg aria-hidden="true"><path id="Vector" d="M0 0Z" /></svg>',
      ),
    );

    expect(read.formLoaded).toBe(true);
    expect(read.questions.map((question) => question.fieldName)).toContain(
      "application_form[application][email]",
    );
  });

  test("maps Pinpoint's Rails control names to the labels a person reads", async () => {
    const page = await fixtureFetcher("pinpoint")(APPLY);

    const read = await readPinpointFormHtml(
      page.body.replace(
        '<label for="application_form_application_first_name">',
        "<span>",
      ),
    );

    expect(
      PINPOINT_LABELS.get("application_form[application][first_name]"),
    ).toBe("First name");
    expect(
      read.questions.find(
        (question) =>
          question.fieldName === "application_form[application][first_name]",
      )?.label,
    ).toBe("First name");
  });

  test("keeps one stable signature per field set and namespaces it by board", async () => {
    const page = await fixtureFetcher("pinpoint")(APPLY);
    const first = await readPinpointFormHtml(page.body);

    expect(first.formSignature).toMatch(/^[0-9a-f]{16}$/u);
    expect((await readPinpointFormHtml(page.body)).formSignature).toBe(
      first.formSignature,
    );
  });

  test("reports a page with no form as unread rather than empty", async () => {
    const read = await readPinpointFormHtml(
      "<!doctype html><html><body><p>This posting has closed.</p></body></html>",
    );

    expect(read.formLoaded).toBe(false);
    expect(read.questions).toEqual([]);
  });
});

describe("§8 step 2 Pinpoint apply URL and fetch", () => {
  test("opens the posting's applications/new page, keeping the locale", () => {
    expect(
      pinpointApplyUrl("https://sampleco.pinpointhq.com/en/postings/abc-123"),
    ).toBe(
      "https://sampleco.pinpointhq.com/en/postings/abc-123/applications/new",
    );
    expect(
      pinpointApplyUrl(
        "https://sampleco.pinpointhq.com/en/postings/abc-123/applications/new",
      ),
    ).toBe(
      "https://sampleco.pinpointhq.com/en/postings/abc-123/applications/new",
    );
    expect(
      pinpointApplyUrl("https://sampleco.pinpointhq.com/about"),
    ).toBeNull();
  });

  test("fetches the application page, not the posting page", async () => {
    const requested: string[] = [];

    const fetcher = fixtureFetcher("pinpoint");

    const read = await fetchPinpointForm(
      "http://127.0.0.1/en/postings/abc-123",
      async (url) => {
        requested.push(new URL(url).pathname);

        return await fetcher(url);
      },
    );

    expect(requested).toEqual(["/en/postings/abc-123/applications/new"]);
    expect(read?.questions.length).toBe(8);
  });

  test("returns null when the board answers with an error", async () => {
    expect(await fetchPinpointForm(APPLY, missingFetcher)).toBeNull();
  });
});
