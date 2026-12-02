/**
 * The live shape of each gated family (`docs/SPEC.md` §8 step 2, §10.2; issue #154).
 *
 * Each fixture is a small PII-free excerpt of the live page recorded on 2026-12-02, with invented tenants and ids.
 * These tests pin the route rules and the form marker each family's reader and filler rely on, so a family is not
 * left pointing at a posting page that no longer carries its form.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isolvedHirePersonGate } from "@overture/engine/ats/isolved-hire/reader";
import { applicantProPersonGate } from "@overture/engine/ats/applicantpro/reader";
import { joinComPersonGate } from "@overture/engine/ats/join-com/reader";
import {
  ONLYFY_FORM_SELECTOR,
  onlyfyApplyUrl,
} from "@overture/engine/ats/onlyfy/reader";
import { readPortalFormHtml } from "@overture/engine/ats/portal/html-form";
import {
  SOFTGARDEN_FORM_SELECTOR,
  softgardenApplyUrl,
} from "@overture/engine/ats/softgarden/reader";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

const fixture = (path: string) => readFileSync(join(FIXTURES, path), "utf8");

describe("§8.2 live gated shapes", () => {
  test("softgarden reads its tenant form and routes through jobdb", async () => {
    const html = fixture("softgarden/live-apply.html");
    const read = await readPortalFormHtml(html, { path: "softgarden" });

    expect(SOFTGARDEN_FORM_SELECTOR).toContain(
      "form[action*='applicationForm']",
    );
    expect(read.formLoaded).toBe(true);
    expect(read.questions.map((question) => question.label)).toContain(
      "Vorname",
    );
  });

  test("onlyfy routes a posting to its application route and finds the client form", () => {
    expect(
      onlyfyApplyUrl(
        "https://sample.onlyfy.jobs/en/job/abc123?utm_source=freehire.me",
      ),
    ).toBe("https://sample.onlyfy.jobs/application/apply/abc123");
    expect(ONLYFY_FORM_SELECTOR).toContain("personal_details[first_name]");
    expect(fixture("onlyfy/live-apply.html")).toContain(
      'name="personal_details[first_name]"',
    );
  });

  test("softgarden keeps the live tenant apply link", () => {
    expect(
      softgardenApplyUrl(
        "https://sample.softgarden.io/job/69137317/Sample-Role?jobDbPVId=1&l=de",
      ),
    ).toBe(
      "https://jobdb.softgarden.de/jobdb/public/jobposting/applyonline/click?jp=69137317&l=de",
    );
  });
});

describe("§8.2 live person-only gates", () => {
  test("JOIN's recorded apply page is the security check", () => {
    expect(
      joinComPersonGate(
        fixture("join-com/gate.html"),
        "https://join.example/companies/sample-company/1001/apply",
      ),
    ).toMatchObject({ reason: "login_failed" });
  });

  test("isolved Hire's recorded posting carries the inline identity check", () => {
    expect(
      isolvedHirePersonGate(fixture("isolved-hire/gate.html")),
    ).toMatchObject({
      reason: "login_failed",
    });
  });

  test("ApplicantPro's recorded posting carries the inline identity check", () => {
    expect(
      applicantProPersonGate(fixture("applicantpro/gate.html")),
    ).toMatchObject({ reason: "login_failed" });
  });
});
