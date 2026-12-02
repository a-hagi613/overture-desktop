import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { Page } from "playwright-core";
import { z } from "zod";

import type { ApplicationAnswer } from "@overture/shared/api";
import type { BrowserDriver } from "@overture/shared/browser-driver";
import {
  applications as applicationsTable,
  events,
  jobs,
} from "@overture/shared/db/desktop-schema";
import { eq } from "drizzle-orm";

import type { AtsAdapter } from "../../engine/src/ats/index.ts";
import { createPacingService } from "../../engine/src/core/pacing.ts";
import { createArtifactStore } from "../../engine/src/submit/artifacts.ts";
import { createDossierWriter } from "../../engine/src/submit/dossier.ts";
import { createSubmitExecutor } from "../../engine/src/submit/executor.ts";
import type { SubmitExecutorDependencies } from "../../engine/src/submit/executor.ts";
import { createLiveViewHub } from "../../engine/src/submit/live-view.ts";
import type { QuotaClient } from "../../engine/src/submit/quota.ts";
import { createSubmitSafety } from "../../engine/src/submit/safety.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const ANSWERS: ApplicationAnswer[] = [
  {
    fieldId: "first_name",
    flagged: false,
    label: "First Name",
    required: true,
    source: "fact",
    value: "Jane",
  },
  {
    fieldId: "email",
    flagged: false,
    label: "Email",
    required: true,
    source: "fact",
    value: "jane.doe@example.test",
  },
];

interface Recorded {
  claims: string[];
  releases: string[];
  clicks: number;
  opens: string[];
  order: string[];
  screenshots: number;
}

const PageSchema = z.custom<Page>();

/** Lets a fake satisfy both the async-function lint rule and its no-empty-await counterpart. */
async function settle(): Promise<void> {
  await Promise.resolve();
}

function fakePage(url: string): Page {
  // SAFETY: fake adapters in this test only call page.url(); the page never drives a real browser.
  return PageSchema.parse({ url: () => url });
}

function fakeDriver(recorded: Recorded): BrowserDriver {
  return {
    close: async () => {
      await settle();
    },
    input: async () => {
      await settle();
    },
    open: async (target) => {
      recorded.opens.push(target);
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

      return {
        failures: [],
        filled: 2,
        formFound: true,
        skipped: 0,
      };
    },
    formSelector: "form#application-form",
    verify: async () => {
      await settle();

      return verification;
    },
    ...overrides,
  };
}

function fakeQuota(
  recorded: Recorded,
  claim?: Awaited<ReturnType<QuotaClient["claim"]>>,
): QuotaClient {
  const outcome = claim ?? { kind: "granted" as const, remainingToday: 4 };

  return {
    claim: async (applicationId) => {
      recorded.claims.push(applicationId);
      recorded.order.push("claim");
      await settle();

      return outcome;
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
  recorded = {
    claims: [],
    clicks: 0,
    opens: [],
    order: [],
    releases: [],
    screenshots: 0,
  };
});

afterEach(() => {
  harness.close();
});

function executor(
  options: {
    adapter?: AtsAdapter;
    quota?: QuotaClient;
    live?: ReturnType<typeof createLiveViewHub>;
  } = {},
) {
  const adapter = options.adapter ?? fakeAdapter();

  const dependencies: SubmitExecutorDependencies = {
    adapters: () => adapter,
    applications: harness.applications,
    artifacts: createArtifactStore({
      database: harness.database,
      directory: `${harness.directory}/artifacts`,
      vault: harness.vault,
    }),
    browser: fakeDriver(recorded),
    clock: harness.clock,
    database: harness.database,
    dossiers: createDossierWriter({
      database: harness.database,
      vault: harness.vault,
    }),
    health: harness.health,
    live: options.live,
    pacing: createPacingService(harness.database),
    quota: options.quota ?? fakeQuota(recorded),
    resume: () => ({
      bytes: new TextEncoder().encode("%PDF-1.4 fixture"),
      filename: "jane-doe-resume.pdf",
    }),
    safety: createSubmitSafety({ packaged: false }),
    screenshot: async () => {
      recorded.screenshots += 1;
      await settle();

      return new Uint8Array([1, 2, 3]);
    },
    store: harness.store,
    submitClick: async () => {
      recorded.clicks += 1;
      recorded.order.push("click");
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

/** §10.2: queued → filling → verifying → submitting → submitted → confirmed. */
describe("§10.2 the submit executor", () => {
  test("takes an approved card through claim, fill, diff, click, confirmation and dossier", async () => {
    const seeded = seedApproved();
    const submit = executor();

    expect(await submit.runNext()).toBe("submitted");

    const detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("confirmed");
    expect(detail.submittedAt).not.toBeNull();
    expect(recorded.claims).toEqual([seeded.applicationId]);
    expect(recorded.clicks).toBe(1);
    expect(recorded.opens).toHaveLength(1);
    expect(recorded.screenshots).toBe(2);
    expect(recorded.order).toEqual(["claim", "click"]);

    const kinds = harness.database.db
      .select()
      .from(events)
      .where(eq(events.applicationId, seeded.applicationId))
      .all()
      .map((event) => event.kind);

    expect(kinds).toContain("quota.claim");
    expect(kinds).toContain("submit.clicking");
    expect(kinds).toContain("dossier");

    const dossier = detail.documents.find((row) => row.kind === "dossier");

    expect(dossier?.body).toContain("First Name [first_name]");
    expect(dossier?.body).toContain("jane-doe-resume.pdf");
    expect(dossier?.body).toContain("Confirmation seen");
    expect(detail.timeline.map((event) => event.kind)).toContain("dossier");

    const artifacts = harness.database.sqlite
      .query<{ kind: string }, []>("SELECT kind FROM artifacts ORDER BY kind")
      .all();

    expect(artifacts.map((row) => row.kind)).toEqual([
      "confirmation",
      "screenshot",
    ]);
  });

  test("parks a changed live form in needs_you(diff_mismatch) and never claims or clicks", async () => {
    const seeded = seedApproved();

    const submit = executor({
      adapter: fakeAdapter({
        verification: {
          captcha: { present: false, provider: null },
          outcome: "form_changed",
          problems: [
            {
              answer: "Janet",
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
    });

    expect(await submit.runNext()).toBe("needs_you");

    const detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("needs_you");
    expect(detail.needsYouReason).toBe("diff_mismatch");
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
  });

  test("never submits without a quota claim", async () => {
    const seeded = seedApproved();

    const submit = executor({
      quota: fakeQuota(recorded, { kind: "refused", reason: "daily_cap" }),
    });

    expect(await submit.runNext()).toBe("needs_you");

    const detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("needs_you");
    expect(detail.needsYouReason).toBe("quota_unavailable");
    expect(recorded.clicks).toBe(0);
  });

  test("a submit that was never clicked is maybe_submitted and gives the claim back", async () => {
    const seeded = seedApproved();

    const submit = createSubmitExecutor({
      adapters: () => fakeAdapter(),
      applications: harness.applications,
      artifacts: createArtifactStore({
        database: harness.database,
        directory: `${harness.directory}/artifacts`,
        vault: harness.vault,
      }),
      browser: fakeDriver(recorded),
      clock: harness.clock,
      database: harness.database,
      dossiers: createDossierWriter({
        database: harness.database,
        vault: harness.vault,
      }),
      pacing: createPacingService(harness.database),
      quota: fakeQuota(recorded),
      resume: () => null,
      safety: createSubmitSafety({ packaged: false }),
      screenshot: async () => {
        await settle();

        return new Uint8Array([1]);
      },
      store: harness.store,
      submitClick: async () => {
        await settle();

        return false;
      },
      vault: harness.vault,
    });

    expect(await submit.runNext()).toBe("submitted");

    const detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("maybe_submitted");
    expect(recorded.releases).toEqual([seeded.applicationId]);
  });

  test("an unknown confirmation is maybe_submitted and is never retried automatically", async () => {
    const seeded = seedApproved();

    const submit = executor({
      adapter: fakeAdapter({
        confirmation: async () => {
          await settle();

          return false;
        },
      }),
    });

    expect(await submit.runNext()).toBe("submitted");

    let detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("maybe_submitted");
    expect(recorded.clicks).toBe(1);
    expect(detail.documents.some((row) => row.kind === "dossier")).toBe(true);

    // A second wake only re-checks the confirmation; it never clicks again.
    expect(await submit.runNext()).toBe("none");

    detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("maybe_submitted");
    expect(recorded.clicks).toBe(1);
  });

  test("paces a second submit to the same ATS family by 180 seconds", async () => {
    const first = seedApproved();
    const submit = executor();

    expect(await submit.runNext()).toBe("submitted");
    expect(harness.applications.detail(first.applicationId).state).toBe(
      "confirmed",
    );

    const second = seedApproved();

    expect(await submit.runNext()).toBe("none");
    expect(harness.applications.detail(second.applicationId).state).toBe(
      "queued",
    );
    expect(recorded.clicks).toBe(1);

    harness.clock.set("2026-12-01T10:03:01.000Z");

    expect(await submit.runNext()).toBe("submitted");
    expect(harness.applications.detail(second.applicationId).state).toBe(
      "confirmed",
    );
  });

  test("a captcha parks the card, keeps the page open and resumes after it is solved", async () => {
    const seeded = seedApproved();
    let captchas = 1;

    const submit = executor({
      adapter: fakeAdapter({
        captcha: async () => {
          await settle();

          return captchas > 0
            ? { present: true, provider: "hcaptcha" }
            : { present: false, provider: null };
        },
      }),
    });

    expect(await submit.runNext()).toBe("needs_you");
    expect(harness.applications.detail(seeded.applicationId)).toMatchObject({
      needsYouReason: "captcha",
      state: "needs_you",
    });
    expect(submit.activeApplicationId()).toBe(seeded.applicationId);
    expect(harness.health.snapshot().captchasByAts["greenhouse"]).toBe(1);

    captchas = 0;

    expect(await submit.runNext()).toBe("submitted");
    expect(harness.applications.detail(seeded.applicationId).state).toBe(
      "confirmed",
    );
  });

  test("parks a person-only gate for Live view and resumes after the person passes it", async () => {
    const seeded = seedApproved();

    let gate: Awaited<ReturnType<NonNullable<AtsAdapter["personGate"]>>> = {
      detail: "the board asks the person to sign in before the form",
      reason: "login_failed",
    };

    let fills = 0;

    const submit = executor({
      adapter: fakeAdapter({
        fill: async () => {
          fills += 1;
          await settle();

          return { failures: [], filled: 2, formFound: true, skipped: 0 };
        },
        personGate: async () => {
          await settle();

          return gate;
        },
      }),
    });

    expect(await submit.runNext()).toBe("needs_you");
    expect(harness.applications.detail(seeded.applicationId)).toMatchObject({
      needsYouReason: "login_failed",
      state: "needs_you",
    });
    expect(submit.activeApplicationId()).toBe(seeded.applicationId);
    expect(fills).toBe(0);
    expect(recorded.clicks).toBe(0);

    gate = null;

    expect(await submit.runNext()).toBe("submitted");
    expect(harness.applications.detail(seeded.applicationId).state).toBe(
      "confirmed",
    );
    expect(fills).toBe(1);
  });

  test("waits while the user holds the wheel and resumes on hand-back", async () => {
    const seeded = seedApproved();
    const live = createLiveViewHub({ clock: harness.clock });
    let captchas = 1;

    const submit = executor({
      adapter: fakeAdapter({
        captcha: async () => {
          await settle();

          return captchas > 0
            ? { present: true, provider: "hcaptcha" }
            : { present: false, provider: null };
        },
      }),
      live,
    });

    expect(await submit.runNext()).toBe("needs_you");
    expect(live.takeOver(seeded.applicationId)).toBe(true);

    expect(await submit.runNext()).toBe("none");
    expect(recorded.clicks).toBe(0);

    captchas = 0;

    expect(live.handBack(seeded.applicationId)).toBe(true);
    expect(await submit.runNext()).toBe("submitted");
    expect(harness.applications.detail(seeded.applicationId).state).toBe(
      "confirmed",
    );
  });
});

/** §2 rule 8: a development build can never click a real ATS submit button. */
describe("§2.8 the development-build submit guard", () => {
  test("refuses a real host before the browser opens and never claims", async () => {
    const seeded = seedApproved();

    harness.database.db
      .update(jobs)
      .set({
        applyUrl: "https://job-boards.greenhouse.io/sampleco/jobs/7006005001",
      })
      .where(eq(jobs.id, seeded.jobId))
      .run();

    const submit = executor();

    expect(await submit.runNext()).toBe("needs_you");

    const detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("needs_you");
    expect(detail.needsYouReason).toBe("adapter_error");
    expect(recorded.opens).toEqual([]);
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
  });

  test("refuses a real page after a fixture URL redirects, before the claim", async () => {
    const seeded = seedApproved();

    harness.database.db
      .update(jobs)
      .set({
        postingId: "7006005001",
        tenant: "sampleco",
      })
      .where(eq(jobs.id, seeded.jobId))
      .run();

    const realPage = PageSchema.parse({
      url: () =>
        "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001",
    });

    const base = fakeDriver(recorded);

    const submit = createSubmitExecutor({
      adapters: () => fakeAdapter(),
      applications: harness.applications,
      artifacts: createArtifactStore({
        database: harness.database,
        directory: `${harness.directory}/artifacts`,
        vault: harness.vault,
      }),
      browser: {
        ...base,
        open: async () => {
          await settle();

          return realPage;
        },
      },
      clock: harness.clock,
      database: harness.database,
      dossiers: createDossierWriter({
        database: harness.database,
        vault: harness.vault,
      }),
      pacing: createPacingService(harness.database),
      quota: fakeQuota(recorded),
      resume: () => null,
      safety: createSubmitSafety({ packaged: false }),
      screenshot: async () => {
        await settle();

        return new Uint8Array([1]);
      },
      store: harness.store,
      submitClick: async () => {
        await settle();

        return true;
      },
      vault: harness.vault,
    });

    expect(await submit.runNext()).toBe("needs_you");

    const detail = harness.applications.detail(seeded.applicationId);

    expect(detail.state).toBe("needs_you");
    expect(detail.needsYouReason).toBe("adapter_error");
    expect(recorded.claims).toEqual([]);
    expect(recorded.clicks).toBe(0);
  });
});

/** §6: crash recovery from every intermediate state. */
describe("§6 submit crash recovery", () => {
  test("submitting becomes maybe_submitted and releases a claim whose click never started", async () => {
    const seeded = harness.seed({
      event: {
        at: "2026-12-02T10:00:00.000Z",
        data: JSON.stringify({ at: "2026-12-02T10:00:00.000Z" }),
        kind: "quota.claim",
      },
      state: "submitting",
    });

    const submit = executor();

    await submit.recover();

    expect(harness.applications.detail(seeded.applicationId).state).toBe(
      "maybe_submitted",
    );
    expect(recorded.releases).toEqual([seeded.applicationId]);
  });

  test("keeps the claim when the click had already started", async () => {
    const seeded = harness.seed({
      event: {
        at: "2026-12-02T10:00:00.000Z",
        data: "{}",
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

    const submit = executor();

    await submit.recover();

    expect(harness.applications.detail(seeded.applicationId).state).toBe(
      "maybe_submitted",
    );
    expect(recorded.releases).toEqual([]);
  });

  test("submitted finishes to confirmed after a restart", async () => {
    const seeded = harness.seed({ state: "submitted" });
    const submit = executor();

    await submit.recover();

    expect(harness.applications.detail(seeded.applicationId).state).toBe(
      "confirmed",
    );
  });

  test("a captcha left by a restart is requeued with a fresh attempt", async () => {
    const seeded = harness.seed({ state: "needs_you" });

    harness.database.db
      .update(applicationsTable)
      .set({ needsYouReason: "captcha" })
      .where(eq(applicationsTable.id, seeded.applicationId))
      .run();

    harness.database.db
      .insert(events)
      .values({
        applicationId: seeded.applicationId,
        at: "2026-12-02T10:00:00.000Z",
        data: JSON.stringify({
          from: "filling",
          priorState: "filling",
          reason: "captcha",
          to: "needs_you",
        }),
        kind: "state",
      })
      .run();

    const submit = executor();

    await submit.recover();

    const row = harness.database.db
      .select()
      .from(applicationsTable)
      .where(eq(applicationsTable.id, seeded.applicationId))
      .get();

    expect(row?.state).toBe("queued");
    expect(row?.attempt).toBe(1);
  });

  test("verifying goes back to queued with the attempt incremented and its unused claim released", async () => {
    const seeded = harness.seed({
      attempt: 0,
      event: {
        at: "2026-12-02T10:00:00.000Z",
        data: "{}",
        kind: "quota.claim",
      },
      state: "verifying",
    });

    const submit = executor();

    await submit.recover();

    const row = harness.database.db
      .select()
      .from(applicationsTable)
      .where(eq(applicationsTable.id, seeded.applicationId))
      .get();

    expect(row?.state).toBe("queued");
    expect(row?.attempt).toBe(1);
    expect(recorded.releases).toEqual([seeded.applicationId]);
  });
});
