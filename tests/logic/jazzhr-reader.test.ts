import { describe, expect, test } from "bun:test";

import {
  fetchJazzhrForm,
  readJazzhrFormHtml,
} from "@overture/engine/ats/jazzhr/reader";

import { fixtureFetcher, missingFetcher } from "./bundle-b-fixture-server.ts";

const APPLY = "http://127.0.0.1/apply/Tk9uQ2V4YW1wbGUx/Sample-Feature-Analyst";

describe("§8 step 2 JazzHR reader", () => {
  test("decodes an escaped ampersand once when grouping a yes/no pair", async () => {
    const html = `<!doctype html><html><body>
      <form id="form_submit_new_resume" method="post">
        <label id='resumator-questionnaire-q1-label' for='resumator-questionnaire-q1' class='control-label'>Do you know C&amp;lt;++?</label>
        <input type="hidden" name="resumator-questionnaire[1]" id="resumator-questionnaire-q1" value="" />
        <label class="checkbox" for="resumator-checkbox-1-1"><input id="resumator-checkbox-1-1" name="resumator-checkbox-1-1" type="checkbox" class="resumator-questionnaire-checkbox" value="Yes" />Yes</label>
        <label class="checkbox" for="resumator-checkbox-1-2"><input id="resumator-checkbox-1-2" name="resumator-checkbox-1-2" type="checkbox" class="resumator-questionnaire-checkbox" value="No" />No</label>
        <input type="submit" value="Submit" />
      </form>
    </body></html>`;

    const read = await readJazzhrFormHtml(html);

    expect(
      read.questions.find(
        (question) => question.fieldName === "resumator-questionnaire[1]",
      )?.label,
    ).toBe("Do you know C&lt;++?");
  });

  test("reads the hosted form's candidate fields and questionnaire", async () => {
    const page = await fixtureFetcher("jazzhr")(APPLY);
    const read = await readJazzhrFormHtml(page.body);

    expect(read.path).toBe("jazzhr_html");
    expect(read.formLoaded).toBe(true);
    expect(read.unhandled).toEqual([]);
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "resumator-firstname-value",
      "resumator-lastname-value",
      "resumator-email-value",
      "resumator-phone-value",
      "resumator-resume-value",
      "resumator-coverletter-value",
      "resumator-license-value",
      "resumator-questionnaire[1433406]",
      "resumator-questionnaire[1433420]",
    ]);

    const byName = new Map(
      read.questions.map((question) => [question.fieldName, question]),
    );

    expect(byName.get("resumator-firstname-value")).toMatchObject({
      fieldType: "text",
      label: "First Name",
      required: true,
    });
    expect(byName.get("resumator-email-value")).toMatchObject({
      fieldType: "text",
      label: "Email Address",
      required: true,
    });
    expect(byName.get("resumator-resume-value")).toMatchObject({
      fieldType: "file",
      label: "Resume",
      required: true,
    });
    expect(byName.get("resumator-coverletter-value")).toMatchObject({
      fieldType: "textarea",
      label: "Cover Letter",
      required: false,
    });
    expect(byName.get("resumator-license-value")).toMatchObject({
      fieldType: "select",
      label: "Do you have a valid driver's license?",
      options: ["No answer", "Yes", "No"],
      required: true,
    });
    expect(byName.get("resumator-questionnaire[1433406]")?.options).toEqual([
      "-- No answer --",
      "High School/GED",
      "College Diploma",
      "Bachelor's Degree",
      "Master's Degree",
    ]);
  });

  test("never reads the form's hidden bookkeeping controls as questions", async () => {
    const page = await fixtureFetcher("jazzhr")(APPLY);
    const read = await readJazzhrFormHtml(page.body);
    const names = read.questions.map((question) => question.fieldName);

    expect(names).not.toContain("form_id");
    expect(names).not.toContain("resumator-subdomain-value");
    expect(names).not.toContain("resumator-job-value");
    expect(names).not.toContain("MAX_FILE_SIZE");
  });

  test("reads radio and checkbox groups with their legend as the question", async () => {
    const page = await fixtureFetcher("jazzhr")(
      "http://127.0.0.1/apply/U2FtcGxlRGF0YTI/Sample-Data-Analyst",
    );

    const read = await readJazzhrFormHtml(page.body);

    const byName = new Map(
      read.questions.map((question) => [question.fieldName, question]),
    );

    expect(byName.get("resumator-questionnaire[1433410]")).toMatchObject({
      fieldType: "radio",
      label: "Are you legally authorised to work in Canada?",
      options: ["Yes", "No"],
      required: true,
    });
    expect(byName.get("resumator-questionnaire[1433412]")).toMatchObject({
      fieldType: "multiselect",
      label: "Which tools do you use?",
      options: ["TypeScript", "SQL", "Figma"],
    });
  });

  test("keeps one stable signature per field set", async () => {
    const page = await fixtureFetcher("jazzhr")(APPLY);
    const first = await readJazzhrFormHtml(page.body);

    expect(first.formSignature).toMatch(/^[0-9a-f]{16}$/u);
    expect((await readJazzhrFormHtml(page.body)).formSignature).toBe(
      first.formSignature,
    );
    expect(
      (
        await readJazzhrFormHtml(
          page.body.replaceAll(
            "resumator-phone-value",
            "resumator-phone-number",
          ),
        )
      ).formSignature,
    ).not.toBe(first.formSignature);
  });

  test("reports a page with no form as unread rather than empty", async () => {
    const read = await readJazzhrFormHtml(
      "<!doctype html><html><body><p>This job is no longer available.</p></body></html>",
    );

    expect(read.formLoaded).toBe(false);
    expect(read.questions).toEqual([]);
  });

  test("fetches the posting's one form over HTTP", async () => {
    const read = await fetchJazzhrForm(APPLY, fixtureFetcher("jazzhr"));

    expect(read?.questions.length).toBe(9);
    expect(await fetchJazzhrForm(APPLY, missingFetcher)).toBeNull();
  });
});
