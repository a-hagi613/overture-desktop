/**
 * The seeded database behind the performance report and its CI guard (`docs/SPEC.md` §20, issue #68).
 *
 * The dataset is deliberately boring: fake companies, fake jobs and cards with fake answers, built with no AI call
 * and no network. It is the shape of a real user's engine after a few months of searching — roughly 500 jobs and
 * 100 cards — so a route timing or payload regression shows up without the cost or flakiness of a live account.
 */

import { applications } from "@overture/shared/db/desktop-schema";
import type { ApplicationState } from "@overture/shared/state-machine";
import type { ApplicationAnswer } from "@overture/shared/api";
import { eq } from "drizzle-orm";

import { createHarness } from "../tests/logic/engine-fixtures.ts";
import type { EngineHarness } from "../tests/logic/engine-fixtures.ts";

/** Jobs stored before any card exists, the way a long search leaves the table. */
export const PERF_JOBS = 500;

/** Cards spread across the states the review, board and Needs you screens read. */
export const PERF_CARDS = 100;

/** The state mix: most cards wait in `ready`, the rest fill the board's other lanes. */
const STATE_MIX: readonly ApplicationState[] = [
  ...Array.from({ length: 55 }, () => "ready" as const),
  ...Array.from({ length: 12 }, () => "approved" as const),
  ...Array.from({ length: 6 }, () => "submitting" as const),
  ...Array.from({ length: 12 }, () => "submitted" as const),
  ...Array.from({ length: 10 }, () => "needs_you" as const),
  ...Array.from({ length: 5 }, () => "rejected" as const),
];

/**
 * Six answers per card, the size a real Greenhouse form produces.
 * @param index The card's position, used to keep fake values distinct.
 * @returns Fake answers, all required fields filled.
 */
function answersFor(index: number): ApplicationAnswer[] {
  return [
    {
      fieldId: "legal_name",
      label: "Full name",
      value: `Alex Example ${String(index)}`,
      source: "fact",
      flagged: false,
      required: true,
    },
    {
      fieldId: "email",
      label: "Email",
      value: `alex${String(index)}@example.test`,
      source: "fact",
      flagged: false,
      required: true,
    },
    {
      fieldId: "phone",
      label: "Phone",
      value: "+1 555 0100",
      source: "fact",
      flagged: false,
      required: true,
    },
    {
      fieldId: "work_auth",
      label: "Are you authorized to work?",
      value: "Authorized to work",
      source: "fact",
      flagged: false,
      required: true,
    },
    {
      fieldId: "salary",
      label: "Salary expectation",
      value: "90000",
      source: "fact",
      flagged: false,
      required: false,
    },
    {
      fieldId: "hear",
      label: "How did you hear about us?",
      value: "Job board",
      source: "guess",
      flagged: true,
      required: false,
    },
  ];
}

/** A small cover letter, so detail payloads carry a real document. */
const COVER_LETTER =
  "Dear hiring team,\n\nI build payment and logistics systems, and I would like to help your team do the same.\n\nSincerely,\nAlex Example";

/**
 * Builds the seeded harness. The caller closes it.
 * @returns A migrated database with 500 jobs and 100 cards, and every engine service wired.
 */
export function createPerfHarness(): EngineHarness {
  const harness = createHarness({ now: "2026-12-01T10:00:00.000Z" });

  for (let index = 0; index < PERF_JOBS; index += 1) {
    harness.seedJob({
      company: `Example Company ${String(index)}`,
      title: index % 3 === 0 ? "Backend engineer" : "Platform engineer",
      place: index % 4 === 0 ? null : "Remote",
      firstSeenAt: new Date(
        Date.UTC(2026, 10, 1, 10, 0, 0) + index * 60_000,
      ).toISOString(),
    });
  }

  for (let index = 0; index < PERF_CARDS; index += 1) {
    const state = STATE_MIX[index] ?? "ready";

    const stateChangedAt = new Date(
      Date.UTC(2026, 10, 20, 10, 0, 0) + index * 60_000,
    ).toISOString();

    const seeded = harness.seed({
      state,
      ats: index % 2 === 0 ? "greenhouse" : "lever",
      company: `Card Company ${String(index)}`,
      title: "Senior platform engineer",
      place: index % 5 === 0 ? null : "Remote",
      stateChangedAt,
      submittedAt: state === "submitted" ? "2026-11-30T09:00:00.000Z" : null,
      answers: answersFor(index),
      documents: [{ kind: "cover_letter", body: COVER_LETTER }],
      event: {
        kind: "prep.card",
        at: stateChangedAt,
        data: JSON.stringify({
          flags: [
            {
              kind: "security_clearance",
              reason:
                "The posting asks for a clearance the user has not recorded",
              quote: "Active security clearance required",
            },
          ],
        }),
      },
    });

    harness.database.db
      .update(applications)
      .set({ score: 50 + (index % 50) })
      .where(eq(applications.id, seeded.applicationId))
      .run();
  }

  return harness;
}
