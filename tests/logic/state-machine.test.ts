import { describe, expect, test } from "bun:test";

import type {
  SubmitGuards,
  TransitionContext,
} from "@overture/shared/state-machine";
import {
  assertTransition,
  canTransition,
  isApplicationState,
  isNeedsYouReason,
  nextStates,
  recoverOnStartup,
  TransitionError,
} from "@overture/shared/state-machine";

const openGuards: SubmitGuards = {
  diffEmpty: true,
  pacingAllowed: true,
  quotaClaimed: true,
};

function contextFor(to: string): TransitionContext {
  if (to === "approved") {
    return { answersHash: "a".repeat(64) };
  }

  if (to === "submitting") {
    return { submitGuards: openGuards };
  }

  return {};
}

describe("§6 happy path", () => {
  test("walks discovered through confirmed", () => {
    const path = [
      ["discovered", "prepping"],
      ["prepping", "ready"],
      ["ready", "approved"],
      ["approved", "queued"],
      ["queued", "filling"],
      ["filling", "verifying"],
      ["verifying", "submitting"],
      ["submitting", "submitted"],
      ["submitted", "confirmed"],
    ] as const;

    for (const [from, to] of path) {
      const context = contextFor(to);

      expect(canTransition(from, to, context)).toBe(true);
      expect(() => assertTransition(from, to, context)).not.toThrow();
    }
  });

  test("refuses a transition it was not asked for", () => {
    expect(nextStates("confirmed")).toEqual([]);
    expect(canTransition("discovered", "submitted")).toBe(false);
    expect(canTransition("ready", "queued")).toBe(false);
  });
});

describe("§6 approval needs the card's answers hash", () => {
  test("allows ready -> approved only with a hash", () => {
    expect(canTransition("ready", "approved")).toBe(false);
    expect(canTransition("ready", "approved", { answersHash: "" })).toBe(false);
    expect(canTransition("ready", "approved", { answersHash: "  " })).toBe(
      false,
    );
    expect(
      canTransition("ready", "approved", { answersHash: "f".repeat(64) }),
    ).toBe(true);
  });

  test("reports the refusal without the hash value", () => {
    expect(() => assertTransition("ready", "approved")).toThrow(
      TransitionError,
    );

    try {
      assertTransition("ready", "approved");
    } catch (error) {
      const message = error instanceof Error ? error.message : "";

      expect(message).toContain("answers hash");
    }
  });

  test("lets the user reject a ready card", () => {
    expect(canTransition("ready", "rejected")).toBe(true);
  });
});

describe("§6 states and reasons read back from the database", () => {
  test("recognises a state and refuses anything else", () => {
    expect(isApplicationState("ready")).toBe(true);
    expect(isApplicationState("maybe_submitted")).toBe(true);
    expect(isApplicationState("approved-ish")).toBe(false);
    expect(isApplicationState("")).toBe(false);
  });

  test("recognises a needs_you reason and refuses anything else", () => {
    expect(isNeedsYouReason("captcha")).toBe(true);
    expect(isNeedsYouReason("quota_unavailable")).toBe(true);
    expect(isNeedsYouReason("paused")).toBe(false);
  });
});

describe("§6 needs_you", () => {
  test("is entered only with a known reason", () => {
    expect(canTransition("prepping", "needs_you")).toBe(false);
    expect(
      canTransition("prepping", "needs_you", {
        needsYouReason: "adapter_error",
      }),
    ).toBe(true);
    expect(
      canTransition("ready", "needs_you", { needsYouReason: "new_question" }),
    ).toBe(true);
    expect(
      canTransition("filling", "needs_you", { needsYouReason: "captcha" }),
    ).toBe(true);
    expect(
      canTransition("verifying", "needs_you", {
        needsYouReason: "quota_unavailable",
      }),
    ).toBe(true);
  });

  test("is not entered from states that cannot ask for help", () => {
    expect(
      canTransition("approved", "needs_you", { needsYouReason: "captcha" }),
    ).toBe(false);
    expect(
      canTransition("queued", "needs_you", { needsYouReason: "captcha" }),
    ).toBe(false);
    expect(
      canTransition("submitting", "needs_you", { needsYouReason: "captcha" }),
    ).toBe(false);
  });

  test("resolves back to the state that asked", () => {
    expect(
      canTransition("needs_you", "verifying", { priorState: "verifying" }),
    ).toBe(true);
    expect(canTransition("needs_you", "ready", { priorState: "ready" })).toBe(
      true,
    );
    expect(canTransition("needs_you", "ready", { priorState: "filling" })).toBe(
      false,
    );
    expect(canTransition("needs_you", "ready")).toBe(false);
  });

  test("allows the user to reject or close from needs_you", () => {
    expect(
      canTransition("needs_you", "rejected", { priorState: "filling" }),
    ).toBe(true);
    expect(
      canTransition("needs_you", "closed", { priorState: "filling" }),
    ).toBe(true);
  });
});

describe("§6 submit gates", () => {
  test("submitting requires an empty diff, allowed pacing and a quota claim", () => {
    expect(canTransition("verifying", "submitting")).toBe(false);
    expect(
      canTransition("verifying", "submitting", {
        submitGuards: {
          diffEmpty: false,
          pacingAllowed: true,
          quotaClaimed: true,
        },
      }),
    ).toBe(false);
    expect(
      canTransition("verifying", "submitting", {
        submitGuards: {
          diffEmpty: true,
          pacingAllowed: false,
          quotaClaimed: true,
        },
      }),
    ).toBe(false);
    expect(
      canTransition("verifying", "submitting", {
        submitGuards: {
          diffEmpty: true,
          pacingAllowed: true,
          quotaClaimed: false,
        },
      }),
    ).toBe(false);
    expect(
      canTransition("verifying", "submitting", { submitGuards: openGuards }),
    ).toBe(true);
  });
});

describe("§6 maybe_submitted is never retried", () => {
  test("only a confirmation check or the user resolves it", () => {
    expect(canTransition("submitting", "maybe_submitted")).toBe(true);
    expect(canTransition("maybe_submitted", "confirmed")).toBe(true);
    expect(canTransition("maybe_submitted", "rejected")).toBe(true);
  });

  test("never returns to queued, filling or submitting", () => {
    for (const to of [
      "queued",
      "filling",
      "verifying",
      "submitting",
      "approved",
    ] as const) {
      expect(canTransition("maybe_submitted", to)).toBe(false);
    }
  });
});

describe("§6 closed", () => {
  test("is reachable from every state before submitting", () => {
    for (const from of [
      "discovered",
      "prepping",
      "ready",
      "approved",
      "queued",
      "filling",
      "verifying",
    ] as const) {
      expect(canTransition(from, "closed")).toBe(true);
    }
  });

  test("is not reachable after submitting", () => {
    expect(canTransition("submitting", "closed")).toBe(false);
    expect(canTransition("submitted", "closed")).toBe(false);
  });

  test("never leaves a terminal state", () => {
    for (const from of ["confirmed", "rejected", "closed"] as const) {
      expect(nextStates(from)).toEqual([]);
    }
  });
});

describe("§6 crash recovery on engine start", () => {
  test("filling and verifying go back to queued with the attempt incremented", () => {
    expect(recoverOnStartup("filling", 0)).toEqual({
      state: "queued",
      attempt: 1,
      needsYouReason: null,
      action: "requeue",
    });
    expect(recoverOnStartup("verifying", 2)).toEqual({
      state: "queued",
      attempt: 3,
      needsYouReason: null,
      action: "requeue",
    });
  });

  test("a third interrupted attempt asks the user instead", () => {
    expect(recoverOnStartup("filling", 3)).toEqual({
      state: "needs_you",
      attempt: 4,
      needsYouReason: "adapter_error",
      action: "requeue",
    });
  });

  test("submitting becomes maybe_submitted and is never retried", () => {
    expect(recoverOnStartup("submitting", 1)).toEqual({
      state: "maybe_submitted",
      attempt: 1,
      needsYouReason: null,
      action: "mark_maybe_submitted",
    });
  });

  test("does not touch any other state", () => {
    for (const state of [
      "discovered",
      "ready",
      "approved",
      "submitted",
      "needs_you",
    ] as const) {
      expect(recoverOnStartup(state, 2)).toEqual({
        state,
        attempt: 2,
        needsYouReason: null,
        action: "unchanged",
      });
    }
  });

  test("the requeued state is a legal transition", () => {
    const recovered = recoverOnStartup("filling", 1);

    expect(canTransition(recovered.state, "filling")).toBe(true);
  });
});
