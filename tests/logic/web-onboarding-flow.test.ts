import { describe, expect, test } from "bun:test";

import {
  ONBOARDING_STEPS,
  resumeStepFor,
  stepAfter,
  stepBefore,
} from "../../web/src/lib/onboarding-flow.ts";
import type { OnboardingProgress } from "../../web/src/lib/onboarding-flow.ts";

const NOTHING_DONE: OnboardingProgress = {
  signedIn: false,
  resumeUploaded: false,
  gapsDone: false,
  preferencesSaved: false,
  started: false,
};

describe("onboarding steps (SPEC §7.0)", () => {
  test("are exactly the five steps in order, with no billing or plan step", () => {
    expect(ONBOARDING_STEPS).toEqual([
      "sign-in",
      "resume",
      "gaps",
      "preferences",
      "matches",
    ]);
  });

  test("walk forward and backward through the five steps", () => {
    expect(stepAfter("sign-in")).toBe("resume");
    expect(stepAfter("matches")).toBeNull();
    expect(stepBefore("resume")).toBe("sign-in");
    expect(stepBefore("sign-in")).toBeNull();
  });
});

describe("resumeStepFor: the user can leave and come back to the same step", () => {
  test("a fresh user starts at sign-in", () => {
    expect(resumeStepFor(NOTHING_DONE)).toBe("sign-in");
  });

  test("a signed-in user with no resume goes to the resume step", () => {
    expect(resumeStepFor({ ...NOTHING_DONE, signedIn: true })).toBe("resume");
  });

  test("after the resume, the gaps step is next", () => {
    expect(
      resumeStepFor({ ...NOTHING_DONE, signedIn: true, resumeUploaded: true }),
    ).toBe("gaps");
  });

  test("after the gaps, preferences are next", () => {
    expect(
      resumeStepFor({
        ...NOTHING_DONE,
        signedIn: true,
        resumeUploaded: true,
        gapsDone: true,
      }),
    ).toBe("preferences");
  });

  test("after preferences are saved, the matches step is next", () => {
    expect(
      resumeStepFor({
        ...NOTHING_DONE,
        signedIn: true,
        resumeUploaded: true,
        gapsDone: true,
        preferencesSaved: true,
      }),
    ).toBe("matches");
  });

  test("once started, onboarding is done and the app takes over", () => {
    expect(
      resumeStepFor({
        signedIn: true,
        resumeUploaded: true,
        gapsDone: true,
        preferencesSaved: true,
        started: true,
      }),
    ).toBe("done");
  });
});
