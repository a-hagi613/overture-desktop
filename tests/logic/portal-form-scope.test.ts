/**
 * A guest board renders more than one form (`docs/SPEC.md` §8 step 2).
 *
 * Hireology puts its application form beside a sign-in form and gives most of its controls an id but no name.
 * The shared HTML read must take the application form, not whichever form happens to have a submit button, and
 * must keep an id-only control: the id is the handle the plan and the filler both use.
 */

import { describe, expect, test } from "bun:test";

import { readPortalFormHtml } from "@overture/engine/ats/portal/html-form";

const PAGE = `<!doctype html><html><body>
  <form id="sign_in" action="/session" method="post">
    <label for="sign_in_email">Email</label>
    <input id="sign_in_email" name="email" type="email" />
    <button type="submit">Sign in</button>
  </form>
  <form data-qa-id="apply-form" action="/applications" method="post">
    <label for="first_name-0-0">First name</label>
    <input id="first_name-0-0" type="text" required />
    <label for="email_address-0-0">Email</label>
    <input id="email_address-0-0" type="email" required />
    <label for="resume-0-0">Resume</label>
    <input id="resume-0-0" type="file" required />
  </form>
</body></html>`;

describe("§8.2 scoping one board's form", () => {
  test("keeps id-only controls and picks the named application form", async () => {
    const read = await readPortalFormHtml(PAGE, {
      formMatch: (attributes) => attributes["data-qa-id"] === "apply-form",
      path: "hireology",
    });

    expect(read.formLoaded).toBe(true);
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "first_name-0-0",
      "email_address-0-0",
      "resume-0-0",
    ]);
    expect(read.questions.map((question) => question.fieldType)).toEqual([
      "text",
      "email",
      "file",
    ]);
  });
});
