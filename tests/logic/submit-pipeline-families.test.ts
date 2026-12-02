import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq } from "drizzle-orm";

import type { ApplicationAnswer } from "@overture/shared/api";
import { jobs } from "@overture/shared/db/desktop-schema";

import { adapterFor } from "@overture/engine/ats";
import { greenhouseBoardUrl } from "@overture/engine/ats/greenhouse/board-url";
import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import { createPacingService } from "@overture/engine/core/pacing";
import { createArtifactStore } from "@overture/engine/submit/artifacts";
import { createDossierWriter } from "@overture/engine/submit/dossier";
import { createSubmitExecutor } from "@overture/engine/submit/executor";
import type { QuotaClient } from "@overture/engine/submit/quota";
import { createSubmitSafety } from "@overture/engine/submit/safety";

import type { AtsFixtureBoard } from "./ats-fixture-server.ts";
import { startAtsFixtureBoard } from "./ats-fixture-server.ts";
import type { BundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import { startBundleFixtureBoard } from "./bundle-b-fixture-server.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";
import type { GreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";
import { startGreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";
import type { PortalFixtureBoard } from "./portal-fixture-server.ts";
import { startPortalFixtureBoard } from "./portal-fixture-server.ts";
import type { WorkdayFixtureTenant } from "./workday-fixture-server.ts";
import { startWorkdayFixtureTenant } from "./workday-fixture-server.ts";

/**
 * The M2 pipeline slice (`docs/SPEC.md` §6, §10.1–§10.7, §20): a fresh engine with recorded (no-AI) prep takes one
 * approved card per family from `queued` through claim, fill, pre-submit diff, fake submit, confirmation, dossier
 * and the Submitted board column. It also pins the three pacing/quota rules that decide whether the click happens.
 *
 * Every board is a loopback fixture; the submit guard and the boards keep the run away from every real ATS.
 */
setDefaultTimeout(300_000);

const browserReady = camoufoxBuildInstalled();

const describeBrowser = browserReady ? describe : describe.skip;

const RESUME_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

const RESUME_FILENAME = "jane-doe-resume.pdf";

const EMAIL = "jane.doe@example.test";

/** Lets a fake quota satisfy the async-function lint rule without doing work. */
async function settle(): Promise<void> {
  await Promise.resolve();
}

interface QuotaRecord {
  claims: string[];
  releases: string[];
}

function quota(record: QuotaRecord): QuotaClient {
  return {
    claim: async (applicationId) => {
      record.claims.push(applicationId);
      await settle();

      return { kind: "granted", remainingToday: 9 };
    },
    release: async (applicationId) => {
      record.releases.push(applicationId);
      await settle();
    },
  };
}

/**
 * The recorded prep output for one family: the answers the person approved, with no AI in the loop.
 * @param values The fake values that family's labels need.
 * @returns The stored answers.
 */
function answers(
  values: readonly {
    fieldId: string;
    label: string;
    value: string;
    fieldType?: string;
    required?: boolean;
  }[],
): ApplicationAnswer[] {
  return values.map((value) => {
    const answer: ApplicationAnswer = {
      fieldId: value.fieldId,
      flagged: false,
      label: value.label,
      required: value.required ?? false,
      source: "fact",
      value: value.value,
    };

    if (value.fieldType !== undefined) {
      answer.fieldType = value.fieldType;
    }

    return answer;
  });
}

const GREENHOUSE_ANSWERS = answers([
  { fieldId: "first_name", label: "First Name", required: true, value: "Jane" },
  { fieldId: "last_name", label: "Last Name", required: true, value: "Doe" },
  {
    fieldId: "email",
    fieldType: "email",
    label: "Email",
    required: true,
    value: EMAIL,
  },
  { fieldId: "phone", fieldType: "phone", label: "Phone", value: "5550100100" },
  {
    fieldId: "cover_letter_text",
    fieldType: "textarea",
    label: "Cover Letter",
    value: "I would like to join the sample team.",
  },
]);

const LEVER_ANSWERS = answers([
  { fieldId: "name", label: "Full name", required: true, value: "Jane Doe" },
  {
    fieldId: "email",
    fieldType: "email",
    label: "Email",
    required: true,
    value: EMAIL,
  },
  { fieldId: "phone", fieldType: "phone", label: "Phone", value: "5550100100" },
  {
    fieldId: "work_auth",
    fieldType: "radio",
    label: "Are you legally authorized to work in Canada?",
    required: true,
    value: "Yes",
  },
  {
    fieldId: "comments",
    fieldType: "textarea",
    label: "Cover Letter",
    value: "I would like to join the sample team.",
  },
]);

const BAMBOOHR_ANSWERS = answers([
  {
    fieldId: "firstName",
    label: "First Name",
    required: true,
    value: "Jane",
  },
  { fieldId: "lastName", label: "Last Name", required: true, value: "Doe" },
  {
    fieldId: "email",
    fieldType: "email",
    label: "Email",
    required: true,
    value: EMAIL,
  },
  {
    fieldId: "countryId.value",
    fieldType: "select",
    label: "Country",
    required: true,
    value: "Canada",
  },
  {
    fieldId: "customQuestionAnswers.dropdown_497",
    fieldType: "select",
    label: "How did you hear about us?",
    value: "Job board",
  },
]);

const CAREERPLUG_ANSWERS = answers([
  {
    fieldId: "first_name",
    label: "First name",
    required: true,
    value: "Jane",
  },
  { fieldId: "last_name", label: "Last name", required: true, value: "Doe" },
  {
    fieldId: "email",
    fieldType: "email",
    label: "Email",
    required: true,
    value: EMAIL,
  },
  {
    fieldId: "work_auth",
    fieldType: "select",
    label: "Are you legally authorized to work in the United States?",
    required: true,
    value: "Yes",
  },
  {
    fieldId: "privacy_consent",
    fieldType: "checkbox",
    label:
      "I agree to the privacy notice and the processing of my personal data.",
    required: true,
    value: "Yes",
  },
]);

const PAYLOCITY_ANSWERS = answers([
  {
    fieldId: "first_name",
    label: "First name",
    required: true,
    value: "Jane",
  },
  { fieldId: "last_name", label: "Last name", required: true, value: "Doe" },
  {
    fieldId: "email",
    fieldType: "email",
    label: "Email",
    required: true,
    value: EMAIL,
  },
  {
    fieldId: "sponsorship_required",
    fieldType: "radio",
    label:
      "Will you now, or in the future, require visa sponsorship to legally work in the country where this role is based?",
    required: true,
    value: "No",
  },
  {
    fieldId: "privacy_consent",
    fieldType: "checkbox",
    label:
      "I agree to the privacy notice and the processing of my personal data.",
    required: true,
    value: "Yes",
  },
]);

const WORKDAY_ANSWERS = answers([
  {
    fieldId: "legalNameSection_firstName",
    label: "Given Name",
    required: true,
    value: "Jane",
  },
  {
    fieldId: "legalNameSection_lastName",
    label: "Family Name",
    required: true,
    value: "Doe",
  },
  {
    fieldId: "email",
    fieldType: "email",
    label: "Email Address",
    required: true,
    value: EMAIL,
  },
  {
    fieldId: "phoneNumber",
    fieldType: "phone",
    label: "Phone Number",
    value: "5550100100",
  },
  {
    fieldId: "addressSection_addressLine1",
    label: "Address Line 1",
    required: true,
    value: "1 Sample Street",
  },
  {
    fieldId: "country",
    fieldType: "select",
    label: "Country",
    value: "Canada",
  },
  {
    fieldId: "question_authorizedToWork",
    fieldType: "radio",
    label: "Are you legally authorized to work in the country of this role?",
    required: true,
    value: "Yes",
  },
  {
    fieldId: "question_website",
    fieldType: "url",
    label: "Portfolio or website",
    value: "https://example.test/jane",
  },
  {
    fieldId: "question_howDidYouHear",
    fieldType: "textarea",
    label: "How did you hear about us?",
    value: "Job board",
  },
]);

/** The families this pipeline slice drives: Greenhouse plus one from each bundle and the account flow. */
type PipelineAts =
  "greenhouse" | "lever" | "bamboohr" | "careerplug" | "paylocity" | "workday";

interface PipelineFamily {
  ats: PipelineAts;
  answers: readonly ApplicationAnswer[];
  applyUrl: (boardUrl: string) => string;
}

const FAMILIES: readonly PipelineFamily[] = [
  {
    ats: "greenhouse",
    answers: GREENHOUSE_ANSWERS,
    applyUrl: (origin) =>
      greenhouseBoardUrl({
        atsJobId: "7006005001",
        boardToken: "sampleco",
        origin,
        region: "us",
      }),
  },
  {
    ats: "lever",
    answers: LEVER_ANSWERS,
    applyUrl: (origin) => `${origin}/sampleco/lever-1001`,
  },
  {
    ats: "bamboohr",
    answers: BAMBOOHR_ANSWERS,
    applyUrl: (origin) => `${origin}/careers/101`,
  },
  {
    ats: "careerplug",
    answers: CAREERPLUG_ANSWERS,
    applyUrl: (origin) => `${origin}/careerplug/jobs/CP-1001`,
  },
  {
    ats: "paylocity",
    answers: PAYLOCITY_ANSWERS,
    applyUrl: (origin) => `${origin}/paylocity/jobs/PAY-1001/apply`,
  },
  {
    ats: "workday",
    answers: WORKDAY_ANSWERS,
    applyUrl: (origin) => `${origin}/apply/application`,
  },
];

/** The board URL for each family this slice drives. */
type BoardUrls = Readonly<Record<PipelineAts, string>>;

/**
 * Builds the executor over one harness, exactly as the engine wires it, with a quota stand-in that records the
 * claim/release calls a local board cannot make.
 * @param harness The migrated engine database and services.
 * @param driver The real apply browser.
 * @param record The quota calls to collect.
 * @returns The executor.
 */
function executorFor(
  harness: EngineHarness,
  driver: CamoufoxDriver,
  record: QuotaRecord,
) {
  return createSubmitExecutor({
    adapters: adapterFor,
    applications: harness.applications,
    artifacts: createArtifactStore({
      database: harness.database,
      directory: join(harness.directory, "artifacts"),
      vault: harness.vault,
    }),
    browser: driver,
    clock: harness.clock,
    database: harness.database,
    dossiers: createDossierWriter({
      database: harness.database,
      vault: harness.vault,
    }),
    health: harness.health,
    pacing: createPacingService(harness.database),
    quota: quota(record),
    resume: () => ({ bytes: RESUME_BYTES, filename: RESUME_FILENAME }),
    safety: createSubmitSafety({ packaged: false }),
    store: harness.store,
    vault: harness.vault,
  });
}

/**
 * Seeds one approved card whose job points at its family's fixture board.
 * @param harness The engine fixture.
 * @param family The family's recorded answers and URL rule.
 * @param boardUrl The fixture origin.
 * @returns The application id and job id.
 */
function seedApproved(
  harness: EngineHarness,
  family: PipelineFamily,
  boardUrl: string,
) {
  const seeded = harness.seed({
    answers: family.answers,
    ats: family.ats,
    state: "ready",
  });

  harness.database.db
    .update(jobs)
    .set({ applyUrl: family.applyUrl(boardUrl) })
    .where(eq(jobs.id, seeded.jobId))
    .run();

  harness.applications.approve(
    seeded.applicationId,
    harness.applications.hashAnswers(seeded.applicationId),
  );

  return seeded;
}

describeBrowser(
  "§10.2 the approved → confirmed pipeline across families",
  () => {
    let driver: CamoufoxDriver;
    let profileDir: string;
    let greenhouse: GreenhouseFixtureBoard;
    let lever: AtsFixtureBoard;
    let bamboohr: BundleFixtureBoard;
    let careerplug: PortalFixtureBoard;
    let paylocity: PortalFixtureBoard;
    let workday: WorkdayFixtureTenant;
    let boards: BoardUrls;

    beforeAll(async () => {
      profileDir = mkdtempSync(join(tmpdir(), "overture-m2-pipeline-"));

      driver = new CamoufoxDriver({
        headless: "virtual",
        os: "linux",
        profileDir,
        windowSize: [1280, 900],
      });

      greenhouse = await startGreenhouseFixtureBoard();
      lever = await startAtsFixtureBoard("lever", [
        { file: "standard.html", path: "/sampleco/lever-1001" },
        {
          file: "confirmation.html",
          location: "/sampleco/lever-1001/thanks",
          method: "POST",
          path: "/sampleco/lever-1001/apply",
        },
        { file: "confirmation.html", path: "/sampleco/lever-1001/thanks" },
      ]);
      bamboohr = await startBundleFixtureBoard("bamboohr");
      careerplug = await startPortalFixtureBoard([
        {
          applyPath: "/careerplug/jobs/CP-1001",
          fixture: "careerplug/apply.html",
          jobPath: "/careerplug/jobs/CP-1001",
        },
      ]);
      paylocity = await startPortalFixtureBoard([
        {
          applyPath: "/paylocity/jobs/PAY-1001/apply",
          fixture: "paylocity/apply.html",
          jobPath: "/paylocity/jobs/PAY-1001/apply",
        },
      ]);
      workday = await startWorkdayFixtureTenant();

      boards = {
        bamboohr: bamboohr.url,
        careerplug: careerplug.url,
        greenhouse: greenhouse.url,
        lever: lever.url,
        paylocity: paylocity.url,
        workday: workday.url,
      };
    });

    afterAll(async () => {
      await driver.close().catch(() => undefined);
      await Promise.all([
        greenhouse.close(),
        lever.close(),
        bamboohr.close(),
        careerplug.close(),
        paylocity.close(),
        workday.close(),
      ]);
      rmSync(profileDir, { force: true, recursive: true });
    });

    test("each family claims, fills, diffs, submits, confirms, records a dossier and lands in Submitted", async () => {
      const harness = createHarness({ now: "2026-12-02T10:00:00.000Z" });
      const record: QuotaRecord = { claims: [], releases: [] };
      const submit = executorFor(harness, driver, record);

      try {
        const seeded = FAMILIES.map((family) =>
          seedApproved(harness, family, boards[family.ats]),
        );

        const runFamily = async (index: number): Promise<void> => {
          const family = FAMILIES[index];

          if (family === undefined) {
            return;
          }

          expect(await submit.runNext()).toBe("submitted");

          const seededApplication = seeded[index];

          if (seededApplication === undefined) {
            throw new Error(`${family.ats} was not seeded`);
          }

          const detail = harness.applications.detail(
            seededApplication.applicationId,
          );

          expect({ ats: family.ats, state: detail.state }).toEqual({
            ats: family.ats,
            state: "confirmed",
          });
          expect(detail.submittedAt).not.toBeNull();
          expect(record.claims).toContain(seededApplication.applicationId);
          expect(record.releases).toEqual([]);

          const dossier = detail.documents.find(
            (row) => row.kind === "dossier",
          );

          expect(dossier?.body).toContain("Confirmation seen");
          expect(dossier?.body).toContain(`ATS ${family.ats}`);
          expect(dossier?.body).toContain(RESUME_FILENAME);
          expect(dossier?.body).toContain("Screenshots");
          expect(dossier?.body).toContain("before submit");

          // The submitted column of the board: states submitted or confirmed (Overture board columns).
          const submittedIds = harness.applications
            .list()
            .filter(
              (row) => row.state === "submitted" || row.state === "confirmed",
            )
            .map((row) => row.id);

          expect(submittedIds).toContain(seededApplication.applicationId);

          await runFamily(index + 1);
        };

        await runFamily(0);

        expect(greenhouse.state.submissions).toBe(1);
        expect(
          lever.state.requests.filter((request) => request.method === "POST"),
        ).toHaveLength(1);
        expect(bamboohr.state.submissions).toBe(1);
        expect(bamboohr.state.confirmationLoads).toBe(1);
        expect(careerplug.state.submissions).toBe(1);
        expect(paylocity.state.submissions).toBe(1);
        expect(workday.state.submissions).toBe(1);
        expect(workday.state.confirmationLoads).toBe(1);
      } finally {
        harness.close();
      }
    });

    test("pacing spaces two sends to the same family by 180 seconds but lets another family through", async () => {
      const harness = createHarness({ now: "2026-12-02T11:00:00.000Z" });
      const record: QuotaRecord = { claims: [], releases: [] };
      const submit = executorFor(harness, driver, record);

      try {
        const first = seedApproved(
          harness,
          {
            answers: LEVER_ANSWERS,
            applyUrl: (origin) => `${origin}/sampleco/lever-1001`,
            ats: "lever",
          },
          boards.lever,
        );

        const second = seedApproved(
          harness,
          {
            answers: LEVER_ANSWERS,
            applyUrl: (origin) => `${origin}/sampleco/lever-1001`,
            ats: "lever",
          },
          boards.lever,
        );

        const other = seedApproved(
          harness,
          {
            answers: BAMBOOHR_ANSWERS,
            applyUrl: (origin) => `${origin}/careers/101`,
            ats: "bamboohr",
          },
          boards.bamboohr,
        );

        expect(await submit.runNext()).toBe("submitted");
        expect(harness.applications.detail(first.applicationId).state).toBe(
          "confirmed",
        );

        // The second Lever card is barred by the 180-second family cooldown, but another family may go now.
        expect(await submit.runNext()).toBe("submitted");
        expect(harness.applications.detail(other.applicationId).state).toBe(
          "confirmed",
        );
        expect(harness.applications.detail(second.applicationId).state).toBe(
          "queued",
        );

        harness.clock.set("2026-12-02T11:02:59.000Z");

        expect(await submit.runNext()).toBe("none");
        expect(harness.applications.detail(second.applicationId).state).toBe(
          "queued",
        );

        harness.clock.set("2026-12-02T11:03:00.000Z");

        expect(await submit.runNext()).toBe("submitted");
        expect(harness.applications.detail(second.applicationId).state).toBe(
          "confirmed",
        );
      } finally {
        harness.close();
      }
    });

    test("the user's daily cap holds the next send until the user's next day", async () => {
      const harness = createHarness({
        now: "2026-12-02T09:00:00.000Z",
        timeZone: "America/Toronto",
      });

      const record: QuotaRecord = { claims: [], releases: [] };
      const submit = executorFor(harness, driver, record);

      try {
        harness.store.putSettings({
          ...harness.store.getSettings(),
          dailyLimit: 1,
          dailyLimitEnabled: true,
        });

        const first = seedApproved(
          harness,
          {
            answers: PAYLOCITY_ANSWERS,
            applyUrl: (origin) => `${origin}/paylocity/jobs/PAY-1001/apply`,
            ats: "paylocity",
          },
          boards.paylocity,
        );

        const second = seedApproved(
          harness,
          {
            answers: PAYLOCITY_ANSWERS,
            applyUrl: (origin) => `${origin}/paylocity/jobs/PAY-1001/apply`,
            ats: "paylocity",
          },
          boards.paylocity,
        );

        expect(await submit.runNext()).toBe("submitted");
        expect(harness.applications.detail(first.applicationId).state).toBe(
          "confirmed",
        );

        expect(await submit.runNext()).toBe("none");
        expect(harness.applications.detail(second.applicationId).state).toBe(
          "queued",
        );

        // 09:00 Toronto on 2 December is 14:00 UTC; the next local day starts at 05:00 UTC on 3 December.
        harness.clock.set("2026-12-03T05:00:00.000Z");

        expect(await submit.runNext()).toBe("submitted");
        expect(harness.applications.detail(second.applicationId).state).toBe(
          "confirmed",
        );
      } finally {
        harness.close();
      }
    });

    test("a submit control that was never clicked is maybe_submitted and returns its quota claim", async () => {
      const board = await startPortalFixtureBoard(
        [
          {
            applyPath: "/paylocity/jobs/PAY-1001/apply",
            fixture: "paylocity/apply.html",
            jobPath: "/paylocity/jobs/PAY-1001/apply",
          },
        ],
        { variant: "no-submit" },
      );

      const harness = createHarness({ now: "2026-12-04T10:00:00.000Z" });
      const record: QuotaRecord = { claims: [], releases: [] };
      const submit = executorFor(harness, driver, record);

      try {
        const seeded = seedApproved(
          harness,
          {
            answers: PAYLOCITY_ANSWERS,
            applyUrl: (origin) => `${origin}/paylocity/jobs/PAY-1001/apply`,
            ats: "paylocity",
          },
          board.url,
        );

        expect(await submit.runNext()).toBe("submitted");

        const detail = harness.applications.detail(seeded.applicationId);

        expect(detail.state).toBe("maybe_submitted");
        expect(record.claims).toEqual([seeded.applicationId]);
        expect(record.releases).toEqual([seeded.applicationId]);
        expect(board.state.submissions).toBe(0);

        const dossier = detail.documents.find((row) => row.kind === "dossier");

        expect(dossier?.body).toContain("Confirmation not seen");
      } finally {
        harness.close();
        await board.close();
      }
    });

    test("a click whose confirmation is unclear is maybe_submitted and keeps its claim", async () => {
      const board = await startPortalFixtureBoard(
        [
          {
            applyPath: "/paylocity/jobs/PAY-1001/apply",
            fixture: "paylocity/apply.html",
            jobPath: "/paylocity/jobs/PAY-1001/apply",
          },
        ],
        { variant: "silent" },
      );

      const harness = createHarness({ now: "2026-12-05T10:00:00.000Z" });
      const record: QuotaRecord = { claims: [], releases: [] };
      const submit = executorFor(harness, driver, record);

      try {
        const seeded = seedApproved(
          harness,
          {
            answers: PAYLOCITY_ANSWERS,
            applyUrl: (origin) => `${origin}/paylocity/jobs/PAY-1001/apply`,
            ats: "paylocity",
          },
          board.url,
        );

        expect(await submit.runNext()).toBe("submitted");

        const detail = harness.applications.detail(seeded.applicationId);

        expect(detail.state).toBe("maybe_submitted");
        expect(record.claims).toEqual([seeded.applicationId]);
        expect(record.releases).toEqual([]);
        expect(board.state.submissions).toBe(1);

        const dossier = detail.documents.find((row) => row.kind === "dossier");

        expect(dossier?.body).toContain("Confirmation not seen");
      } finally {
        harness.close();
        await board.close();
      }
    });
  },
);
