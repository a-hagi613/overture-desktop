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
  planChosen: false,
  started: false,
};

describe("onboarding steps (SPEC §7.0)", () => {
  test("are the five Overture steps plus the plan step, in order", () => {
    expect(ONBOARDING_STEPS).toEqual([
      "sign-in",
      "resume",
      "gaps",
      "preferences",
      "plan",
      "matches",
    ]);
  });

  test("walk forward and backward through the steps", () => {
    expect(stepAfter("sign-in")).toBe("resume");
    expect(stepAfter("preferences")).toBe("plan");
    expect(stepAfter("plan")).toBe("matches");
    expect(stepAfter("matches")).toBeNull();
    expect(stepBefore("resume")).toBe("sign-in");
    expect(stepBefore("plan")).toBe("preferences");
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

  test("after preferences are saved, the plan step is next", () => {
    expect(
      resumeStepFor({
        ...NOTHING_DONE,
        signedIn: true,
        resumeUploaded: true,
        gapsDone: true,
        preferencesSaved: true,
      }),
    ).toBe("plan");
  });

  test("after the plan step is recorded, the matches step is next", () => {
    expect(
      resumeStepFor({
        ...NOTHING_DONE,
        signedIn: true,
        resumeUploaded: true,
        gapsDone: true,
        preferencesSaved: true,
        planChosen: true,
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
        planChosen: true,
        started: true,
      }),
    ).toBe("done");
  });
});
