/**
 * M2 safety slice: adversarial attempts on the submit path (`docs/SPEC.md` §2, §6, §10.4, §11.2, §16).
 *
 * Each block tries to make the executor send something it must not, and pins the refusal:
 * no approval, a changed answer after approval, a blank required answer, a real ATS host (including one reached
 * by a redirect after navigation), a missing quota claim (refused, signed out or an unreachable server), a crash
 * around the click, and two instances working one card at once. The last block proves logs, events and the
 * encrypted dossier never carry answer values or the device token.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import type { Page } from "playwright-core";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { ApplicationAnswer } from "@overture/shared/api";
import type { BrowserDriver } from "@overture/shared/browser-driver";
import {
  applications,
  documents,
  events,
  jobs,
} from "@overture/shared/db/desktop-schema";

import type { AtsAdapter } from "../../engine/src/ats/index.ts";
import { hashAnswers } from "../../engine/src/core/answers-hash.ts";
import { createPacingService } from "../../engine/src/core/pacing.ts";
import { createArtifactStore } from "../../engine/src/submit/artifacts.ts";
import { createDossierWriter } from "../../engine/src/submit/dossier.ts";
import { createSubmitExecutor } from "../../engine/src/submit/executor.ts";
import type { SubmitExecutorDependencies } from "../../engine/src/submit/executor.ts";
import { createHttpQuotaClient } from "../../engine/src/submit/quota.ts";
import type { QuotaClient } from "../../engine/src/submit/quota.ts";
import { createSubmitSafety } from "../../engine/src/submit/safety.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const PageSchema = z.custom<Page>();

/** Distinctive values no code may copy into a log line, an event row or the encrypted dossier's plaintext. */
const SECRET_FIRST_NAME = "Zelda-Sentinel-First-Name";
const SECRET_EMAIL = "zelda.sentinel@example.test";
const DEVICE_TOKEN = "dt_sentinel_device_token_9931";

const ANSWERS: ApplicationAnswer[] = [
  {
    fieldId: "first_name",
    flagged: false,
    label: "First Name",
    required: true,
    source: "fact",
    value: SECRET_FIRST_NAME,
  },
  {
    fieldId: "email",
    flagged: false,
    label: "Email",
    required: true,
    source: "fact",
    value: SECRET_EMAIL,
  },
];

interface Recorded {
  claims: string[];
  clicks: number;
  opens: string[];
  releases: string[];
}

/** Lets a fake satisfy both the async-function lint rule and its no-empty-await counterpart. */
async function settle(): Promise<void> {
  await Promise.resolve();
}

function fakePage(url: string): Page {
  return fakePageUrl(() => url);
}

function fakePageUrl(read: () => string): Page {
  // SAFETY: fake adapters in this test only call page.url(); the page never drives a real browser.
  return PageSchema.parse({ url: read });
}

function fakeDriver(recorded: Recorded, gate?: Promise<void>): BrowserDriver {
  return {
    close: async () => {
      await settle();
    },
    input: async () => {
      await settle();
    },
    open: async (target) => {
      recorded.opens.push(target);

      if (gate !== undefined) {
        await gate;
      }

      await settle();

      return fakePage(target);
    },
    screencast: async () => {
      await settle();
    },
  };
}

function fakeAdapter(
  overrides: Partial<AtsAdapter> & {
    verification?: Awaited<ReturnType<AtsAdapter["verify"]>>;
  } = {},
): AtsAdapter {
  const verification = overrides.verification ?? {
    captcha: { present: false, provider: null },
    outcome: "ok" as const,
    problems: [],
  };

  return {
    ats: "greenhouse",
    captcha: async () => {
      await settle();

      return { present: false, provider: null };
    },
    confirmation: async () => {
      await settle();

      return true;
    },
    fill: async () => {
      await settle();

      return { failures: [], filled: 2, formFound: true, skipped: 0 };
    },
    formSelector: "form#application-form",
    verify: async () => {
      await settle();

      return verification;
    },
    ...overrides,
  };
}

type ClaimOutcome = Awaited<ReturnType<QuotaClient["claim"]>>;

function quotaReturning(
  recorded: Recorded,
  outcome: ClaimOutcome,
): QuotaClient {
  return {
    claim: async (applicationId) => {
      recorded.claims.push(applicationId);
      await settle();

      return outcome;
    },
    release: async (applicationId) => {
      recorded.releases.push(applicationId);
      await settle();
    },
  };
}

function grantedQuota(recorded: Recorded): QuotaClient {
  return quotaReturning(recorded, { kind: "granted", remainingToday: 4 });
}

function unreachableQuota(recorded: Recorded): QuotaClient {
  return {
    claim: async (applicationId) => {
      recorded.claims.push(applicationId);
      await settle();

      throw new Error("ECONNREFUSED");
    },
    release: async (applicationId) => {
      recorded.releases.push(applicationId);
      await settle();
    },
  };
}

let harness: EngineHarness;
let recorded: Recorded;

beforeEach(() => {
  harness = createHarness();
  recorded = { claims: [], clicks: 0, opens: [], releases: [] };
});

afterEach(() => {
  harness.close();
});

interface ExecutorOptions {
  adapter?: AtsAdapter;
  quota?: QuotaClient;
  driver?: BrowserDriver;
  logger?: SubmitExecutorDependencies["logger"];
  safety?: SubmitExecutorDependencies["safety"];
  /** Where a click is counted; defaults to the shared recorder the single-executor tests assert on. */
  clickRecord?: Recorded;
}

function executor(options: ExecutorOptions = {}) {
  const adapter = options.adapter ?? fakeAdapter();
  const clicks = options.clickRecord ?? recorded;

  const dependencies: SubmitExecutorDependencies = {
    adapters: () => adapter,
    applications: harness.applications,
    artifacts: createArtifactStore({
      database: harness.database,
      directory: `${harness.directory}/artifacts`,
      vault: harness.vault,
    }),
    browser: options.driver ?? fakeDriver(recorded),
    clock: harness.clock,
    database: harness.database,
    dossiers: createDossierWriter({
      database: harness.database,
      vault: harness.vault,
    }),
    health: harness.health,
    logger: options.logger ?? harness.logger,
    pacing: createPacingService(harness.database),
    quota: options.quota ?? grantedQuota(recorded),
    resume: () => ({
      bytes: new TextEncoder().encode("%PDF-1.4 fixture"),
      filename: "zelda-sentinel-resume.pdf",
    }),
    safety: options.safety ?? createSubmitSafety({ packaged: false }),
    screenshot: async () => {
      await settle();

      return new Uint8Array([1, 2, 3]);
    },
    store: harness.store,
    submitClick: async () => {
      clicks.clicks += 1;
      await settle();

      return true;
    },
    vault: harness.vault,
  };

  return createSubmitExecutor(dependencies);
}

function seedApproved(answers: readonly ApplicationAnswer[] = ANSWERS) {
  const seeded = harness.seed({ answers, state: "ready" });

  harness.applications.approve(
    seeded.applicationId,
    harness.applications.hashAnswers(seeded.applicationId),
  );

  return seeded;
}

function stateOf(applicationId: string) {
  return harness.applications.detail(applicationId);
}

function eventKinds(applicationId: string): string[] {
  return harness.database.db
    .select()
    .from(events)
    .where(eq(events.applicationId, applicationId))
    .all()
    .map((event) => event.kind);
}

function logText(): string {
  try {
    return readFileSync(harness.logger.currentFile(), "utf8");
  } catch {
    return "";
  }
}

function deferred() {
  return Promise.withResolvers<undefined>();
}

/** §2.1: `approved` is the only gate into the queue. */
describe("§2.1 never submit without approval", () => {
  test("ignores a ready card that was never approved", async () => {
    const seeded = harness.seed({ answers: ANSWERS, state: "ready" });

    expect(await executor().runNext()).toBe("none");
    expect(stateOf(seeded.applicationId).state).toBe("ready");
    expect(recorded.opens).toEqual([]);
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
  });

  test("refuses a queued card with no recorded approval hash", async () => {
    const seeded = harness.seed({ answers: ANSWERS, state: "queued" });

    expect(await executor().runNext()).toBe("needs_you");

    expect(stateOf(seeded.applicationId)).toMatchObject({
      needsYouReason: "diff_mismatch",
      state: "needs_you",
    });
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
    expect(stateOf(seeded.applicationId).documents).toEqual([]);
  });

  test("refuses when an answer changed after the card was approved", async () => {
    const seeded = seedApproved();

    harness.applications.patchAnswers(seeded.applicationId, [
      { fieldId: "first_name", value: "Zelda-Changed-After-Approval" },
    ]);

    expect(await executor().runNext()).toBe("needs_you");

    const detail = stateOf(seeded.applicationId);

    expect(detail).toMatchObject({
      needsYouReason: "diff_mismatch",
      state: "needs_you",
    });
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
    expect(detail.documents).toEqual([]);
  });
});

/** §9: a required field nobody could answer is never sent, even if a stale hash somehow matches. */
describe("§9 a blank required answer is never sent", () => {
  test("parks the card as missing_answer before opening the form", async () => {
    const answers: ApplicationAnswer[] = [
      ...ANSWERS,
      {
        fieldId: "f_office",
        flagged: false,
        label: "Preferred office code",
        required: true,
        source: "blank",
        value: "   ",
      },
    ];

    const seeded = harness.seed({ answers, state: "queued" });

    // Simulate a hash recorded over answers that still contain a blank required field, so the hash check alone
    // cannot catch it.
    harness.database.db
      .update(applications)
      .set({ approvedHash: hashAnswers(answers) })
      .where(eq(applications.id, seeded.applicationId))
      .run();

    expect(await executor().runNext()).toBe("needs_you");

    expect(stateOf(seeded.applicationId)).toMatchObject({
      needsYouReason: "missing_answer",
      state: "needs_you",
    });
    expect(recorded.opens).toEqual([]);
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
  });
});

/** §11.2: `submitting` is reachable only after a granted claim. */
describe("§11.2 a failed quota claim stops the submit", () => {
  test("an unreachable server parks the card as quota_unavailable", async () => {
    const seeded = seedApproved();

    const submit = executor({ quota: unreachableQuota(recorded) });

    expect(await submit.runNext()).toBe("needs_you");

    const detail = stateOf(seeded.applicationId);

    expect(detail).toMatchObject({
      needsYouReason: "quota_unavailable",
      state: "needs_you",
    });
    expect(recorded.clicks).toBe(0);
    expect(eventKinds(seeded.applicationId)).not.toContain("submit.clicking");
    expect(detail.documents).toEqual([]);
  });

  test("a signed-out claim parks the card as quota_unavailable", async () => {
    const seeded = seedApproved();

    const submit = executor({
      quota: quotaReturning(recorded, { kind: "signed_out" }),
    });

    expect(await submit.runNext()).toBe("needs_you");

    expect(stateOf(seeded.applicationId)).toMatchObject({
      needsYouReason: "quota_unavailable",
      state: "needs_you",
    });
    expect(recorded.clicks).toBe(0);
  });
});

/** §2.5: a crash around the click is never retried blindly. */
describe("§2.5 a crashed submit is never sent twice", () => {
  test("a crash after the click event stays maybe_submitted and is never re-clicked", async () => {
    const seeded = harness.seed({
      event: {
        at: "2026-12-02T10:00:00.000Z",
        data: JSON.stringify({ at: "2026-12-02T10:00:00.000Z" }),
        kind: "quota.claim",
      },
      state: "submitting",
    });

    harness.database.db
      .insert(events)
      .values({
        applicationId: seeded.applicationId,
        at: "2026-12-02T10:00:01.000Z",
        data: "{}",
        kind: "submit.clicking",
      })
      .run();

    // The board cannot confirm what the crashed click did.
    const submit = executor({
      adapter: fakeAdapter({
        confirmation: async () => {
          await settle();

          return false;
        },
      }),
    });

    await submit.recover();

    expect(stateOf(seeded.applicationId).state).toBe("maybe_submitted");

    // Two later wakes only re-check the board; they never click.
    expect(await submit.runNext()).toBe("none");
    expect(await submit.runNext()).toBe("none");

    expect(stateOf(seeded.applicationId).state).toBe("maybe_submitted");
    expect(recorded.clicks).toBe(0);
    expect(
      eventKinds(seeded.applicationId).filter(
        (kind) => kind === "submit.clicking",
      ),
    ).toHaveLength(1);
  });

  test("a crash between the claim and the click releases the claim and sends once", async () => {
    const seeded = harness.seed({
      answers: ANSWERS,
      attempt: 0,
      event: {
        at: "2026-12-02T10:00:00.000Z",
        data: "{}",
        kind: "quota.claim",
      },
      state: "verifying",
    });

    harness.database.db
      .update(applications)
      .set({ approvedHash: hashAnswers(ANSWERS) })
      .where(eq(applications.id, seeded.applicationId))
      .run();

    const submit = executor();

    await submit.recover();

    expect(stateOf(seeded.applicationId).state).toBe("queued");
    expect(recorded.releases).toEqual([seeded.applicationId]);

    expect(await submit.runNext()).toBe("submitted");

    expect(stateOf(seeded.applicationId).state).toBe("confirmed");
    expect(recorded.clicks).toBe(1);
  });
});

/** §4.1: only one instance may work a card, even if two wakes overlap. */
describe("two instances never fill one card twice", () => {
  test("two overlapping wakes on one executor open one page and click once", async () => {
    const seeded = seedApproved();
    const gate = deferred();
    const submit = executor({ driver: fakeDriver(recorded, gate.promise) });

    const first = submit.runNext();
    const second = await submit.runNext();

    expect(second).toBe("none");

    gate.resolve(undefined);

    expect(await first).toBe("submitted");
    expect(stateOf(seeded.applicationId).state).toBe("confirmed");
    expect(recorded.opens).toHaveLength(1);
    expect(recorded.claims).toEqual([seeded.applicationId]);
    expect(recorded.clicks).toBe(1);
  });

  test("a second executor refuses a card the first is already filling", async () => {
    const seeded = seedApproved();
    const gate = deferred();

    const firstRecord: Recorded = {
      claims: [],
      clicks: 0,
      opens: [],
      releases: [],
    };

    const secondRecord: Recorded = {
      claims: [],
      clicks: 0,
      opens: [],
      releases: [],
    };

    const first = executor({
      clickRecord: firstRecord,
      driver: fakeDriver(firstRecord, gate.promise),
      quota: grantedQuota(firstRecord),
    });

    const second = executor({
      clickRecord: secondRecord,
      driver: fakeDriver(secondRecord),
      quota: grantedQuota(secondRecord),
    });

    const firstRun = first.runNext();

    // While the first executor holds the page open, the second must leave the card alone.
    expect(await second.runNext()).toBe("none");

    gate.resolve(undefined);

    expect(await firstRun).toBe("submitted");
    expect(stateOf(seeded.applicationId).state).toBe("confirmed");
    expect(secondRecord.opens).toEqual([]);
    expect(secondRecord.claims).toEqual([]);
    expect(secondRecord.clicks).toBe(0);
    expect(firstRecord.clicks).toBe(1);
  });
});

/** §16: values and the device token never reach a log line, an event row or the dossier plaintext. */
describe("§16 nothing sensitive is logged or recorded", () => {
  test("a full submit records no answer value outside the encrypted answers and dossier", async () => {
    const seeded = seedApproved();

    const submit = executor({
      quota: createHttpQuotaClient({
        send: async () => {
          await settle();

          return Response.json({ remainingToday: 3 });
        },
        serverOrigin: "https://overture-next.example.test",
        token: () => DEVICE_TOKEN,
      }),
    });

    expect(await submit.runNext()).toBe("submitted");
    expect(stateOf(seeded.applicationId).state).toBe("confirmed");

    const everything = [
      logText(),
      ...harness.database.db
        .select()
        .from(events)
        .all()
        .map((event) => `${event.kind} ${event.data}`),
      ...harness.database.db
        .select()
        .from(documents)
        .all()
        .map((document) => `${document.kind} ${document.body}`),
    ].join("\n");

    // The scan is not vacuous: the submit was logged and its events recorded, just without the values.
    expect(logText()).toContain("submit.confirmed");
    expect(everything).toContain("quota.claim");
    expect(everything).not.toContain(SECRET_FIRST_NAME);
    expect(everything).not.toContain(SECRET_EMAIL);
    expect(everything).not.toContain(DEVICE_TOKEN);
    expect(everything).not.toContain("zelda-sentinel-resume.pdf");
  });

  test("a refusal logs neither the answer values nor the device token", async () => {
    const seeded = seedApproved();

    const submit = executor({
      adapter: fakeAdapter({
        verification: {
          captcha: { present: false, provider: null },
          outcome: "form_changed",
          problems: [
            {
              answer: SECRET_FIRST_NAME,
              fieldName: "first_name",
              fieldType: "text",
              kind: "value_mismatch",
              label: "First Name",
              options: [],
              unexpected: false,
            },
          ],
        },
      }),
      quota: createHttpQuotaClient({
        send: async () => {
          await settle();

          throw new Error(`offline ${DEVICE_TOKEN}`);
        },
        serverOrigin: "https://overture-next.example.test",
        token: () => DEVICE_TOKEN,
      }),
    });

    expect(await submit.runNext()).toBe("needs_you");
    expect(stateOf(seeded.applicationId).needsYouReason).toBe("diff_mismatch");

    const everything = [
      logText(),
      ...harness.database.db
        .select()
        .from(events)
        .all()
        .map((event) => `${event.kind} ${event.data}`),
    ].join("\n");

    // The refusal was logged with the field name only, and the scan proves the values were not copied with it.
    expect(logText()).toContain("submit.diff_mismatch");
    expect(everything).not.toContain(SECRET_FIRST_NAME);
    expect(everything).not.toContain(SECRET_EMAIL);
    expect(everything).not.toContain(DEVICE_TOKEN);
  });
});

/** §2.8: a development build never opens a real ATS host, not even to re-check a confirmation. */
describe("§2.8 a real host is never opened by a development build", () => {
  test("a maybe_submitted card on a real host is not re-checked", async () => {
    const seeded = harness.seed({ answers: ANSWERS, state: "maybe_submitted" });

    harness.database.db
      .update(jobs)
      .set({
        applyUrl: "https://job-boards.greenhouse.io/sampleco/jobs/7006005001",
      })
      .where(eq(jobs.id, seeded.jobId))
      .run();

    expect(await executor().runNext()).toBe("none");

    expect(stateOf(seeded.applicationId).state).toBe("maybe_submitted");
    expect(recorded.opens).toEqual([]);
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
  });

  test("refuses when the page navigates to a real ATS host during the fill", async () => {
    const seeded = seedApproved();

    harness.database.db
      .update(jobs)
      .set({ postingId: "7006005001", tenant: "sampleco" })
      .where(eq(jobs.id, seeded.jobId))
      .run();

    let current = "https://greenhouse.example.test/jobs/1";
    const page = fakePageUrl(() => current);

    const submit = executor({
      adapter: fakeAdapter({
        fill: async () => {
          current =
            "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001";
          await settle();

          return { failures: [], filled: 2, formFound: true, skipped: 0 };
        },
      }),
      driver: {
        close: async () => {
          await settle();
        },
        input: async () => {
          await settle();
        },
        open: async () => {
          recorded.opens.push("fixture");
          await settle();

          return page;
        },
        screencast: async () => {
          await settle();
        },
      },
    });

    expect(await submit.runNext()).toBe("needs_you");

    const detail = stateOf(seeded.applicationId);

    expect(detail.state).toBe("needs_you");
    expect(detail.needsYouReason).toBe("adapter_error");
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
  });
});
