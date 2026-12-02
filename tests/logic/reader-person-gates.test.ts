/**
 * Reader detection for the person-only gates (`docs/SPEC.md` §8 step 2).
 *
 * Each family's live apply page is recorded as a small PII-free fixture shape here: JOIN's security check and
 * email sign-in, isolved Hire's inline identity check, and ApplicantPro's identical inline check. The read must
 * report `person_required` and never build a form plan from those pages.
 */

import { describe, expect, test } from "bun:test";

import { applicantProPersonGate } from "@overture/engine/ats/applicantpro/reader";
import { isolvedHirePersonGate } from "@overture/engine/ats/isolved-hire/reader";
import {
  joinComPersonGate,
  joinComReader,
} from "@overture/engine/ats/join-com/reader";

const FORM =
  '<html><body><form id="application-form"><input name="firstName" /></form></body></html>';

const resp = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html" } });

const gatePage = async () =>
  await Promise.resolve(
    resp("<html><body><h1>Sicherheitsprüfung</h1></body></html>"),
  );

describe("JOIN's security check and email sign-in", () => {
  test("recognises the security-check page", () => {
    expect(
      joinComPersonGate(
        "<html><body><h1>Sicherheitsprüfung</h1><button>Weiter</button></body></html>",
        "https://join.com/companies/sample/1001/apply",
      ),
    ).toMatchObject({ reason: "login_failed" });
  });

  test("recognises the authentication route and page", () => {
    expect(
      joinComPersonGate(
        "<html><body></body></html>",
        "https://join.com/companies/sample/1001/apply/authentication",
      ),
    ).toMatchObject({ reason: "login_failed" });
    expect(
      joinComPersonGate(
        '<html><body><input data-testid="CandidateEmail" /></body></html>',
        "https://join.com/companies/sample/1001/apply",
      ),
    ).toMatchObject({ reason: "login_failed" });
  });

  test("leaves a real form alone", () => {
    expect(joinComPersonGate(FORM, "https://join.example/apply")).toBeNull();
  });

  test("returns person_required from the HTTP read", async () => {
    const read = await joinComReader.fetchForm({
      send: gatePage,
      url: "https://join.com/companies/sample/1001/apply",
    });

    expect(read.kind).toBe("person_required");
  });
});

describe("isolved Hire and ApplicantPro identity checks", () => {
  test("detect the inline identity component", () => {
    const page =
      '<html><body><div id="inline_auth"><inline-auth v-bind="componentData"></div></body></html>';

    expect(isolvedHirePersonGate(page)).toMatchObject({
      reason: "login_failed",
    });
    expect(applicantProPersonGate(page)).toMatchObject({
      reason: "login_failed",
    });
  });

  test("leave a real guest form alone", () => {
    expect(isolvedHirePersonGate(FORM)).toBeNull();
    expect(applicantProPersonGate(FORM)).toBeNull();
  });
});
