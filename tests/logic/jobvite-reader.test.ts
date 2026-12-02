import { describe, expect, test } from "bun:test";

import {
  fetchJobviteForm,
  jobviteApplyUrl,
  jobvitePageIsClosed,
  readJobviteFormHtml,
} from "@overture/engine/ats/jobvite/reader";

import { fixtureFetcher, missingFetcher } from "./bundle-b-fixture-server.ts";

const APPLY = "http://127.0.0.1/acme/job/JV-1001/apply";

describe("§8 step 2 Jobvite reader", () => {
  test("reads the main fields and the next step's pre-screening questions", async () => {
    const page = await fixtureFetcher("jobvite")(APPLY);
    const read = readJobviteFormHtml(page.body);

    expect(read.path).toBe("jobvite_html");
    expect(read.formLoaded).toBe(true);
    expect(read.unhandled).toEqual([]);
    expect(read.formSignature).toMatch(/^[0-9a-f]{16}$/u);

    const byLabel = new Map(
      read.questions.map((question) => [question.label, question]),
    );

    expect(byLabel.get("First Name")).toMatchObject({
      fieldName: "input-yNPjYfwD",
      fieldType: "text",
      required: true,
    });
    expect(byLabel.get("Email Address")).toMatchObject({
      fieldName: "input-yOPjYfwE",
      fieldType: "email",
      required: true,
    });
    expect(byLabel.get("Country")).toMatchObject({
      fieldName: "input-yV0qYfw3",
      fieldType: "select",
      options: ["United States", "Canada"],
    });
    expect(byLabel.get("Are you authorised to work here?")).toMatchObject({
      fieldName: "yQ4kYfwW",
      fieldType: "radio",
      options: ["No", "Yes"],
    });
    expect(byLabel.get("Which languages do you speak?")).toMatchObject({
      fieldName: "yZ9kYfwL",
      fieldType: "multiselect",
      options: ["English", "French"],
    });
    expect(byLabel.get("Anything else we should know?")).toMatchObject({
      fieldName: "input-yA1kYfwM",
      fieldType: "textarea",
    });
    expect(
      byLabel.get("Are you willing to complete a background check?"),
    ).toMatchObject({
      fieldName: "f0",
      fieldType: "radio",
      required: true,
      options: ["Yes", "No"],
    });
    expect(byLabel.get("Earliest start date")).toMatchObject({
      fieldName: "input-date8",
      fieldType: "date",
      required: true,
    });
  });

  test("returns an unread form when the page is not a Jobvite apply page", () => {
    const read = readJobviteFormHtml("<html><body>not a form</body></html>");

    expect(read.questions).toEqual([]);
    expect(read.formSignature).toBe("");
    expect(read.formLoaded).toBe(false);
  });

  test("reads the payload even when the page names its key in markup first", async () => {
    const page = await fixtureFetcher("jobvite")(APPLY);
    const html = `<div ng-repeat="field in applyFields" ng-class="[active, invalid]"></div>${page.body}`;

    const read = readJobviteFormHtml(html);

    expect(read.formLoaded).toBe(true);
    expect(read.questions.map((question) => question.label)).toContain(
      "First Name",
    );
  });

  test("reads a JSON-quoted payload key", () => {
    const html =
      '<script>window.preloaded = {"applyFields": [{"fieldId": 7, "fieldType": "Text", "name": "First Name", "required": true}]};</script>';

    const read = readJobviteFormHtml(html);

    expect(read.formLoaded).toBe(true);
    expect(read.questions).toEqual([
      {
        fieldName: "input-7",
        fieldType: "text",
        label: "First Name",
        options: [],
        required: true,
      },
    ]);
  });

  test("gives the same signature to the same field names and a different one otherwise", async () => {
    const page = await fixtureFetcher("jobvite")(APPLY);
    const first = readJobviteFormHtml(page.body);

    const second = readJobviteFormHtml(page.body);

    const changed = readJobviteFormHtml(
      page.body.replaceAll("yPPjYfwF", "yPPjYfwG"),
    );

    expect(second.formSignature).toBe(first.formSignature);
    expect(changed.formSignature).not.toBe(first.formSignature);
  });
});

describe("§8 step 2 Jobvite apply URL and closed copy", () => {
  test("turns a posting URL into its apply page without duplicating /apply", () => {
    expect(jobviteApplyUrl("https://jobs.jobvite.com/acme/job/JV-1001")).toBe(
      "https://jobs.jobvite.com/acme/job/JV-1001/apply",
    );
    expect(
      jobviteApplyUrl("https://jobs.jobvite.com/acme/job/JV-1001/apply"),
    ).toBe("https://jobs.jobvite.com/acme/job/JV-1001/apply");
    expect(jobviteApplyUrl("https://jobs.jobvite.com/acme/jobs")).toBeNull();
  });

  test("recognises the board's closed copy", () => {
    expect(
      jobvitePageIsClosed(
        "<p>This job is no longer accepting applications.</p>",
      ),
    ).toBe(true);
    expect(jobvitePageIsClosed("<p>Apply for this job</p>")).toBe(false);
  });

  test("fetches the apply page over HTTP", async () => {
    const requested: string[] = [];

    const fetcher = fixtureFetcher("jobvite");

    const read = await fetchJobviteForm(
      "http://127.0.0.1/acme/job/JV-1001",
      async (url) => {
        requested.push(new URL(url).pathname);

        return await fetcher(url);
      },
    );

    expect(requested).toEqual(["/acme/job/JV-1001/apply"]);
    expect(read?.questions.length).toBe(11);
    expect(await fetchJobviteForm(APPLY, missingFetcher)).toBeNull();
  });
});
