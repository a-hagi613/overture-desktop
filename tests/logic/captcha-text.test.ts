/**
 * Captcha copy is a challenge, ordinary security wording is not (`docs/SPEC.md` §10.5).
 *
 * A false positive pauses a real submit for Live view, so the text fallback must only fire on copy a challenge
 * renders. Ashby's live form asks candidates about "security checks via SUPO"; that sentence is not a captcha.
 */

import { describe, expect, test } from "bun:test";

import { captchaTextChallenge } from "@overture/engine/ats/greenhouse/captcha";

describe("§10.5 captcha text", () => {
  test("does not call an Ashby security-check question a captcha", () => {
    expect(
      captchaTextChallenge(
        "As part of our recruitment process, we engage in security checks via SUPO. To facilitate the security check, please provide details of all countries where you hold citizenship.",
      ),
    ).toBe(false);
  });

  test("recognises the copy a challenge renders", () => {
    expect(captchaTextChallenge("Please verify that you are human")).toBe(true);
    expect(captchaTextChallenge("I'm not a robot")).toBe(true);
    expect(captchaTextChallenge("Complete the captcha to continue")).toBe(true);
  });

  test("ignores the word captcha alone", () => {
    expect(captchaTextChallenge("We use reCAPTCHA on this form.")).toBe(false);
  });
});
