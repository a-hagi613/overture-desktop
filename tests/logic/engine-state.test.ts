import { afterEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { applicationAnswers, events } from "@overture/shared/db/desktop-schema";
import { TransitionError } from "@overture/shared/state-machine";

import {
  ApplicationError,
  createApplicationService,
} from "../../engine/src/core/applications.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const StateEventDataSchema = z.object({
  from: z.string(),
  to: z.string(),
  summary: z.string(),
});

const RecoveryEventDataSchema = z.object({
  from: z.string(),
  to: z.string(),
  action: z.string(),
});

const harnesses: EngineHarness[] = [];

function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

afterEach(() => {
  for (const created of harnesses.splice(0)) {
    created.close();
  }
});

describe("§6 state transitions and the event log", () => {
  test("writes the state change and its events row together", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "discovered" });

    engine.applications.transition(seeded.applicationId, {
      to: "prepping",
      summary: "started preparation",
    });

    const detail = engine.applications.detail(seeded.applicationId);

    const rows = engine.database.db
      .select()
      .from(events)
      .where(eq(events.applicationId, seeded.applicationId))
      .all();

    expect(detail.state).toBe("prepping");
    expect(detail.timeline).toHaveLength(1);
    expect(detail.timeline[0]?.kind).toBe("state");
    expect(detail.timeline[0]?.summary).toBe("started preparation");
    expect(rows).toHaveLength(1);

    const data = StateEventDataSchema.parse(JSON.parse(rows[0]?.data ?? "{}"));

    expect(data).toEqual({
      from: "discovered",
      to: "prepping",
      summary: "started preparation",
    });
    expect(detail.stateChangedAt).toBe(rows[0]?.at ?? "missing");
  });

  test("refuses an illegal transition without writing anything", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "discovered" });

    expect(() =>
      engine.applications.transition(seeded.applicationId, { to: "approved" }),
    ).toThrow(TransitionError);

    expect(engine.applications.detail(seeded.applicationId).state).toBe(
      "discovered",
    );
    expect(
      engine.database.db
        .select()
        .from(events)
        .where(eq(events.applicationId, seeded.applicationId))
        .all(),
    ).toHaveLength(0);
  });

  test("refuses needs_you without a known reason and submitting without gates", () => {
    const engine = harness();
    const ready = engine.seed({ state: "ready" });

    expect(() =>
      engine.applications.transition(ready.applicationId, { to: "needs_you" }),
    ).toThrow(TransitionError);

    const verifying = engine.seed({ state: "verifying" });

    expect(() =>
      engine.applications.transition(verifying.applicationId, {
        to: "submitting",
      }),
    ).toThrow(TransitionError);

    expect(
      engine.database.db
        .select()
        .from(events)
        .where(eq(events.applicationId, verifying.applicationId))
        .all(),
    ).toHaveLength(0);
  });
});

describe("§6 approve hash", () => {
  const answers = [
    {
      fieldId: "f_name",
      label: "Full name",
      value: "Ada Lovelace",
      source: "fact" as const,
      flagged: false,
    },
    {
      fieldId: "f_hear",
      label: "How did you hear about us",
      value: "Job board",
      source: "guess" as const,
      flagged: true,
    },
  ];

  test("approves only with the hash of the answers actually stored", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready", answers });
    const hash = engine.applications.hashAnswers(seeded.applicationId);

    expect(() =>
      engine.applications.approve(seeded.applicationId, "0".repeat(64)),
    ).toThrow(ApplicationError);

    const detail = engine.applications.approve(seeded.applicationId, hash);

    expect(detail.state).toBe("approved");
    expect(detail.approvedHash).toBe(hash);
    expect(detail.timeline.at(-1)?.summary).toBe("ready -> approved");
  });

  test("refuses a stale hash after the answers changed", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready", answers });
    const staleHash = engine.applications.hashAnswers(seeded.applicationId);

    engine.applications.patchAnswers(seeded.applicationId, [
      { fieldId: "f_name", value: "Ada Byron" },
    ]);

    let refusal: ApplicationError | null = null;

    try {
      engine.applications.approve(seeded.applicationId, staleHash);
    } catch (error) {
      if (error instanceof ApplicationError) {
        refusal = error;
      } else {
        throw error;
      }
    }

    expect(refusal?.status).toBe(409);
    expect(refusal?.code).toBe("stale_hash");
    expect(engine.applications.detail(seeded.applicationId).state).toBe(
      "ready",
    );
  });

  test("refuses to approve a card whose required field is still empty", () => {
    const engine = harness();

    const blanks = [
      ...answers,
      {
        fieldId: "f_office",
        label: "Preferred office code",
        value: "",
        source: "blank" as const,
        flagged: false,
        required: true,
      },
    ];

    const seeded = engine.seed({ state: "ready", answers: blanks });
    const hash = engine.applications.hashAnswers(seeded.applicationId);

    let refusal: ApplicationError | null = null;

    try {
      engine.applications.approve(seeded.applicationId, hash);
    } catch (error) {
      if (error instanceof ApplicationError) {
        refusal = error;
      } else {
        throw error;
      }
    }

    expect(refusal?.status).toBe(409);
    expect(refusal?.code).toBe("required_answer_missing");
    expect(engine.applications.detail(seeded.applicationId).state).toBe(
      "ready",
    );
  });

  test("approves once the person has filled the empty required field", () => {
    const engine = harness();

    const blanks = [
      ...answers,
      {
        fieldId: "f_office",
        label: "Preferred office code",
        value: "",
        source: "blank" as const,
        flagged: false,
        required: true,
      },
    ];

    const seeded = engine.seed({ state: "ready", answers: blanks });
    const beforeFilling = engine.applications.hashAnswers(seeded.applicationId);

    engine.applications.patchAnswers(seeded.applicationId, [
      { fieldId: "f_office", value: "NYC-2" },
    ]);

    const filled = engine.applications.hashAnswers(seeded.applicationId);

    expect(filled).not.toBe(beforeFilling);

    // The hash the card showed before the fill no longer matches, so an approve made against it is refused.
    expect(() =>
      engine.applications.approve(seeded.applicationId, beforeFilling),
    ).toThrow(ApplicationError);

    const detail = engine.applications.approve(seeded.applicationId, filled);

    expect(detail.state).toBe("approved");
    expect(
      detail.answers.find((answer) => answer.fieldId === "f_office")?.value,
    ).toBe("NYC-2");
  });

  test("stores answers encrypted and reads them back", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready", answers });

    const rows = engine.database.db
      .select()
      .from(applicationAnswers)
      .where(eq(applicationAnswers.applicationId, seeded.applicationId))
      .all();

    expect(rows).toHaveLength(2);

    for (const row of rows) {
      expect(row.value.startsWith("v1.")).toBe(true);
      expect(row.value).not.toContain("Ada Lovelace");
      expect(row.value).not.toContain("Job board");
    }

    expect(
      engine.applications
        .detail(seeded.applicationId)
        .answers.map((answer) => answer.value),
    ).toEqual(["Job board", "Ada Lovelace"]);
  });
});

describe("§6 needs_you resolution", () => {
  test("returns to the state that asked for help", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    engine.applications.transition(seeded.applicationId, {
      to: "needs_you",
      context: { needsYouReason: "captcha" },
      summary: "captcha on the form",
    });

    expect(
      engine.applications.detail(seeded.applicationId).needsYouReason,
    ).toBe("captcha");

    const resumed = engine.applications.resolveNeedsYou(
      seeded.applicationId,
      "resumed",
    );

    expect(resumed.state).toBe("ready");
    expect(resumed.needsYouReason).toBeNull();
    expect(resumed.timeline.at(-1)?.summary).toBe(
      "needs_you -> ready (resolved)",
    );
  });

  test("rejects a needs_you application without resuming it", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    engine.applications.transition(seeded.applicationId, {
      to: "needs_you",
      context: { needsYouReason: "missing_answer" },
    });

    const rejected = engine.applications.resolveNeedsYou(
      seeded.applicationId,
      "rejected",
    );

    expect(rejected.state).toBe("rejected");
  });

  test("refuses to resolve an application that is not in needs_you", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    expect(() =>
      engine.applications.resolveNeedsYou(seeded.applicationId, "resumed"),
    ).toThrow(ApplicationError);
  });
});

describe("§6 startup recovery", () => {
  test("requeues interrupted fills, asks after three attempts and never retries a submit", () => {
    const engine = harness();
    const filling = engine.seed({ state: "filling", attempt: 0 });
    const verifying = engine.seed({ state: "verifying", attempt: 3 });
    const submitting = engine.seed({ state: "submitting", attempt: 0 });
    const settled = engine.seed({ state: "confirmed" });

    const recovered = engine.applications.recoverInterrupted();

    expect(recovered.map((entry) => entry.id).toSorted()).toEqual(
      [
        filling.applicationId,
        verifying.applicationId,
        submitting.applicationId,
      ].toSorted(),
    );

    const requeued = engine.applications.detail(filling.applicationId);
    const asked = engine.applications.detail(verifying.applicationId);
    const maybe = engine.applications.detail(submitting.applicationId);

    expect(requeued.state).toBe("queued");
    expect(asked.state).toBe("needs_you");
    expect(asked.needsYouReason).toBe("adapter_error");
    expect(maybe.state).toBe("maybe_submitted");
    expect(engine.applications.detail(settled.applicationId).state).toBe(
      "confirmed",
    );

    expect(
      engine.database.db
        .select()
        .from(events)
        .where(eq(events.kind, "recovery"))
        .all(),
    ).toHaveLength(3);

    expect(engine.applications.recoverInterrupted()).toHaveLength(0);
    expect(engine.applications.detail(submitting.applicationId).state).toBe(
      "maybe_submitted",
    );

    const resumed = engine.applications.resolveNeedsYou(
      verifying.applicationId,
      "resumed",
    );

    expect(resumed.state).toBe("verifying");
  });

  test("recovery events are written with the recovered state in one transaction", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "filling", attempt: 1 });

    engine.clock.set("2026-12-02T09:00:00.000Z");
    engine.applications.recoverInterrupted();

    const detail = engine.applications.detail(seeded.applicationId);

    const rows = engine.database.db
      .select()
      .from(events)
      .where(eq(events.applicationId, seeded.applicationId))
      .all();

    expect(detail.state).toBe("queued");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.at).toBe("2026-12-02T09:00:00.000Z");
    expect(
      RecoveryEventDataSchema.parse(JSON.parse(rows[0]?.data ?? "{}")),
    ).toMatchObject({
      from: "filling",
      to: "queued",
      action: "requeue",
    });
  });
});

describe("§6 service construction", () => {
  test("creates a service over the same database the routes use", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    const service = createApplicationService({
      database: engine.database,
      vault: engine.vault,
      clock: engine.clock,
    });

    expect(service.detail(seeded.applicationId).state).toBe("ready");
    expect(service.list("ready")).toHaveLength(1);
    expect(service.list("approved")).toHaveLength(0);
  });
});
