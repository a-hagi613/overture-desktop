/**
 * A fresh engine database with realistic review cards for the M1 slice (`docs/SPEC.md` §8, §9, §21).
 *
 * The cards are produced by the real P4 prep seam against PII-free Greenhouse questions and posting copy, so the
 * review screen sees exactly what a fresh user would see: a ⚠️ guess, an empty required field, knockout flags and a
 * generated cover letter. Facts, companies and people here are invented; nothing is submitted anywhere.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  AiBatchRequest,
  AiCallRequest,
  AiClient,
} from "@overture/engine/ai/client";
import { createApplicationService } from "../../engine/src/core/applications.ts";
import type { ApplicationService } from "../../engine/src/core/applications.ts";
import type { Clock } from "../../engine/src/core/clock.ts";
import { createEventBus } from "../../engine/src/core/event-bus.ts";
import { upsertFact } from "../../engine/src/core/facts.ts";
import { createStore } from "../../engine/src/core/store.ts";
import type { EngineStore } from "../../engine/src/core/store.ts";
import { createVault, generateMasterKey } from "../../engine/src/db/crypto.ts";
import type { Vault } from "../../engine/src/db/crypto.ts";
import { migrateEngineDatabase } from "../../engine/src/db/migrations.ts";
import { openEngineDatabase } from "../../engine/src/db/open.ts";
import type { EngineDatabase } from "../../engine/src/db/open.ts";
import { createLogger } from "../../engine/src/obs/logger.ts";
import { createGreenhouseQuestionsReader } from "../../engine/src/prep/form-read.ts";
import type { HttpSend } from "../../engine/src/prep/http.ts";
import { memoryPlanCache } from "../../engine/src/prep/plan-cache.ts";
import { createPrepService } from "../../engine/src/prep/prep-service.ts";
import {
  applications,
  companies,
  jobs,
  postings,
  userResumes,
} from "@overture/shared/db/desktop-schema";

/** One seeded review card, named for the tests that walk it. */
export interface SeededCard {
  applicationId: string;
  company: string;
  title: string;
  /** The unknown required question left empty, when the card has one. */
  emptyRequiredField: string | null;
  /** The whitelisted ⚠️ guess, when the card has one. */
  guessField: string | null;
  /** The generated cover letter body, when the card has one. */
  coverLetter: string | null;
  score: number | null;
}

/** Everything one review run needs. */
export interface SeededReview {
  directory: string;
  dbPath: string;
  key: Uint8Array;
  cards: SeededCard[];
  /** A `needs_you(captcha)` card for the Needs you screen. */
  needsYouId: string;
  /** A card the engine finds mid-fill, for the crash-recovery check. */
  fillingId: string;
  close: () => void;
}

const RESUME_TEXT = [
  "Jordan Avery",
  "Senior Backend Engineer",
  "Built a payments API in Go and Postgres that handled 4 million requests a day.",
  "Led a team of four engineers and mentored two junior developers.",
].join("\n");

const FACTS = {
  legal_name: "Jordan Avery",
  email: "jordan.avery@example.test",
  phone: "+1 555 0100",
  current_city: "Ottawa",
  current_country: "Canada",
  current_job_title: "Senior Backend Engineer",
  current_employer: "Northwind Logistics",
  notice_period: "6 weeks",
  birth_year: "1990",
  degree_highest: "B.Sc. Computer Science",
  linkedin_url: "example.test/in/jordan-avery",
  work_auth: "Yes",
  sponsorship_required: "No",
  "work_auth:CA": "Yes",
  "sponsorship_required:CA": "No",
} satisfies Readonly<Record<string, string>>;

function question(
  label: string,
  required: boolean,
  name: string,
  type: string,
  values: readonly string[] = [],
) {
  return {
    label,
    required,
    fields: [
      {
        name,
        type,
        values: values.map((value, index) => ({ label: value, value: index })),
      },
    ],
  };
}

interface QuestionOptions {
  guess: boolean;
  unknownRequired: boolean;
  letter: boolean;
}

/**
 * The Greenhouse questions payload for one card. Every name is PII-free and the options mirror a real board.
 * @param options Which questions this posting asks.
 * @returns The payload the questions reader parses.
 */
function questionsPayload(options: QuestionOptions) {
  const base = [
    question("First Name", true, "first_name", "input_text"),
    question("Last Name", true, "last_name", "input_text"),
    question("Email", true, "email", "input_email"),
    question("Resume/CV", true, "resume", "input_file"),
    question("Phone", false, "phone", "input_text"),
    question("Current location", false, "question_location", "input_text"),
    question("LinkedIn Profile", false, "question_linkedin", "input_url"),
    question(
      "Are you legally authorized to work in Canada?",
      true,
      "question_1",
      "multi_value_single_select",
      ["Yes", "No"],
    ),
    question(
      "Will you now or in the future require sponsorship for employment visa status?",
      true,
      "question_2",
      "multi_value_single_select",
      ["Yes", "No"],
    ),
    question(
      "Are you 18 years of age or older?",
      true,
      "question_3",
      "multi_value_single_select",
      ["Yes", "No"],
    ),
    question("What is your preferred name?", false, "question_4", "input_text"),
  ];

  if (options.guess) {
    base.push(
      question(
        "How did you hear about us?",
        false,
        "question_5",
        "multi_value_single_select",
        ["Job board", "Referral", "Other"],
      ),
    );
  }

  if (options.letter) {
    base.push(
      question(
        "What interests you about this role?",
        false,
        "question_6",
        "textarea",
      ),
      question("Cover Letter", false, "question_7", "textarea"),
    );
  }

  base.push(question("Expected salary", false, "question_8", "input_text"));

  if (options.unknownRequired) {
    base.push(
      question(
        "What is your favourite testing framework, and why?",
        true,
        "question_11",
        "textarea",
      ),
    );
  }

  return { id: 4521, questions: base };
}

interface FakeAi extends AiClient {
  scores: number[];
}

const SCORE_REPLIES = [
  { role_fit: 40, skills: 30, level: 20, logistics: 10 },
  { role_fit: 30, skills: 10, level: 0, logistics: 0 },
  { role_fit: 30, skills: 20, level: 0, logistics: 10 },
  { role_fit: 15, skills: 0, level: 4, logistics: 0 },
];

function fakeAi(scores: readonly number[]): FakeAi {
  let scoreIndex = 0;
  let mappingIndex = 0;
  const purposes = new Map<string, "mapping" | "score" | "other">();

  const writingReply = JSON.stringify({
    sentences: [
      {
        text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
        resume_line_ids: ["L3"],
      },
      {
        text: "I led a team of four engineers and mentored two junior developers.",
        resume_line_ids: ["L4"],
      },
    ],
  });

  return {
    scores: [...scores],
    message: async (request: AiCallRequest) => {
      await Promise.resolve(request);

      if (request.purpose === "prep_score") {
        const reply = SCORE_REPLIES[scoreIndex] ?? SCORE_REPLIES[0];

        scoreIndex += 1;

        return {
          text: JSON.stringify({
            blockers: [],
            reasons: [
              "The posting asks for Go and Postgres, which your last role used.",
              "The team and mentoring scope matches your last two years.",
            ],
            ...reply,
          }),
          tokensIn: 10,
          tokensOut: 10,
          model: "claude-haiku-5-5",
        };
      }

      return {
        text: writingReply,
        tokensIn: 10,
        tokensOut: 10,
        model: "claude-haiku-5-5",
      };
    },
    batch: async (requests: readonly AiBatchRequest[]) => {
      await Promise.resolve(requests);

      let accepted: "mapping" | "score" | "other" = "other";

      if (requests.every((request) => request.purpose === "prep_score")) {
        accepted = "score";
      } else if (
        requests.every((request) => request.purpose === "prep_question")
      ) {
        accepted = "mapping";
      }

      const id = `${accepted}-${String(purposes.size)}`;

      purposes.set(id, accepted);

      return { id, status: "ended" };
    },
    batchResults: async (batchId: string) => {
      await Promise.resolve(batchId);

      const purpose = purposes.get(batchId) ?? "other";

      if (purpose === "mapping") {
        mappingIndex += 1;

        return [
          {
            customId: "question-0",
            ok: true,
            text: JSON.stringify({ fact_key: "", kind: "unknown" }),
          },
        ];
      }

      if (purpose === "score") {
        const reply = SCORE_REPLIES[scoreIndex] ?? SCORE_REPLIES[0];

        scoreIndex += 1;

        return [
          {
            customId: "score-0",
            ok: true,
            text: JSON.stringify({
              blockers: [],
              reasons: [
                "The posting asks for Go and Postgres, which your last role used.",
                "The team and mentoring scope matches your last two years.",
              ],
              ...reply,
            }),
          },
        ];
      }

      return [
        { customId: `other-${String(mappingIndex)}`, ok: false, text: "" },
      ];
    },
    pauseState: () => ({ paused: false, reason: null }),
    resume: () => undefined,
  };
}

interface CardSpec {
  slug: string;
  company: string;
  title: string;
  place: string;
  description: string;
  questions: QuestionOptions;
  /** `pending` cards stay in discovery until the spec prepares them with the bank. */
  state?: "prepped" | "pending";
}

const CARDS: readonly CardSpec[] = [
  {
    slug: "examplelabs",
    company: "Example Labs",
    title: "Staff Platform Engineer",
    place: "Ottawa, Canada",
    description:
      "Example Labs builds billing software for freight companies. You will own the billing platform, work in Go and Postgres, and mentor two engineers. Applicants must be legally authorized to work in Canada. This role does not offer visa sponsorship. An active security clearance is required for this position. A valid driver's licence is required to visit customer sites. This position requires living in Vancouver and working from our Vancouver office three days a week.",
    questions: { guess: true, unknownRequired: true, letter: true },
    state: "prepped",
  },
  {
    slug: "northwindlabs",
    company: "Northwind Labs",
    title: "Senior Backend Engineer",
    place: "Remote",
    description:
      "Northwind Labs builds scheduling software. You will work in TypeScript and Postgres on a small platform team.",
    questions: { guess: true, unknownRequired: true, letter: false },
    state: "pending",
  },
  {
    slug: "contosoanalytics",
    company: "Contoso Analytics",
    title: "Staff Data Engineer",
    place: "Ottawa, Canada",
    description:
      "Contoso Analytics owns a warehouse used across the company. A current security clearance is required because the team works on public-sector data. A valid driver's licence is required for quarterly site visits. This role requires living in Vancouver.",
    questions: { guess: false, unknownRequired: false, letter: false },
    state: "prepped",
  },
  {
    slug: "fabrikamhealth",
    company: "Fabrikam Health",
    title: "Platform Engineer",
    place: "Ottawa, Canada",
    description:
      "Fabrikam Health runs a patient scheduling platform. You will work in Go and Postgres with a team of four.",
    questions: { guess: false, unknownRequired: false, letter: true },
    state: "prepped",
  },
];

/**
 * Parses one fetch URL, so a host is compared exactly and never by substring.
 * @param url The absolute request URL.
 * @returns The parsed URL, or null when it is not a URL.
 */
function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }

    throw error;
  }
}

/**
 * The board tenant from the questions API path (`/v1/boards/<tenant>/jobs/<posting>`).
 * @param pathname The parsed URL path.
 * @returns The tenant, or null when the path is not the questions route.
 */
function greenhouseTenant(pathname: string): string | null {
  const segments = pathname.split("/").filter((segment) => segment.length > 0);

  return segments[0] === "v1" && segments[1] === "boards"
    ? (segments[2] ?? null)
    : null;
}

/**
 * The PII-free board and live page the P4 reader fetches in a test, keyed by tenant.
 * @returns A transport that answers the Greenhouse questions API and the posting page.
 */
function fixtureSend(): HttpSend {
  const payloads = new Map(
    CARDS.map((spec) => [spec.slug, questionsPayload(spec.questions)]),
  );

  return async (url) => {
    await Promise.resolve(url);

    const parsed = parseUrl(url);

    if (parsed === null) {
      return new Response("not found", { status: 404 });
    }

    if (parsed.hostname === "boards-api.greenhouse.io") {
      const tenant = greenhouseTenant(parsed.pathname);

      const payload = tenant === null ? undefined : payloads.get(tenant);

      return Response.json(payload ?? { id: 0, questions: [] });
    }

    if (parsed.hostname === "boards.greenhouse.io") {
      return new Response(
        "<html><body><form id='application_form'></form></body></html>",
        { headers: { "content-type": "text/html" }, status: 200 },
      );
    }

    return new Response("not found", { status: 404 });
  };
}

interface SeedContext {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
  applications: ApplicationService;
  store: EngineStore;
}

interface SeededRowIds {
  applicationId: string;
  companyId: string;
  jobId: string;
}

function insertCard(
  context: SeedContext,
  spec: CardSpec,
  state: "discovered" | "needs_you" | "filling",
  at: string,
): SeededRowIds {
  const companyId = `company-${spec.slug}`;
  const jobId = `job-${spec.slug}`;
  const applicationId = `app-${spec.slug}`;

  context.database.db
    .insert(companies)
    .values({
      id: companyId,
      domain: `${spec.slug}.example.test`,
      name: spec.company,
    })
    .run();

  context.database.db
    .insert(jobs)
    .values({
      id: jobId,
      ats: "greenhouse",
      tenant: spec.slug,
      postingId: `posting-${spec.slug}`,
      applyUrl: `https://boards.greenhouse.io/${spec.slug}/jobs/posting-${spec.slug}`,
      companyId,
      title: spec.title,
      place: spec.place,
      firstSeenAt: at,
    })
    .run();

  context.database.db
    .insert(postings)
    .values({
      id: `posting-row-${spec.slug}`,
      sourceSlug: `freehire-${spec.slug}`,
      fetchedAt: at,
      postedAt: at,
      raw: JSON.stringify({
        description: spec.description,
        location: spec.place,
        remote: spec.place === "Remote",
        work_mode: spec.place === "Remote" ? "remote" : "onsite",
      }),
      jobId,
    })
    .run();

  context.database.db
    .insert(applications)
    .values({
      id: applicationId,
      jobId,
      state,
      stateChangedAt: at,
      needsYouReason: state === "needs_you" ? "captcha" : null,
    })
    .run();

  return { applicationId, companyId, jobId };
}

/**
 * Builds a fresh, migrated engine database with four ready cards, one Needs you card and one mid-fill card.
 * @param scores The score each card gets, in insertion order.
 * @returns The seeded database and the ids the test walks.
 */
export async function seedReviewCards(
  scores: readonly number[] = [100, 40, 20, 60],
): Promise<SeededReview> {
  const directory = mkdtempSync(join(tmpdir(), "overture-m1-review-"));
  const dbPath = join(directory, "engine.db");
  const key = generateMasterKey();
  const database = openEngineDatabase(dbPath);

  migrateEngineDatabase(database);

  const vault = createVault(key);

  let minute = 0;

  const clock: Clock = {
    now: () =>
      new Date(`2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`),
  };

  const applicationsService = createApplicationService({
    bus: createEventBus(),
    clock,
    database,
    vault,
  });

  const store = createStore({
    clock,
    database,
    timeZone: "UTC",
    vault,
  });

  const logger = createLogger({ clock, directory: join(directory, "logs") });

  const context: SeedContext = {
    applications: applicationsService,
    clock,
    database,
    store,
    vault,
  };

  for (const [factKey, value] of Object.entries(FACTS)) {
    upsertFact(
      { clock, database, vault },
      { at: clock.now().toISOString(), key: factKey, source: "user", value },
    );
  }

  // A real onboarding upload stores the resume row; prep reads it for letters, score and the resume file field.
  const resumeId = "resume-jordan-avery";

  database.db
    .insert(userResumes)
    .values({
      id: resumeId,
      filename: "jordan-avery-resume.pdf",
      extractedText: vault.seal("user_resumes", resumeId, RESUME_TEXT),
      linesJson: vault.seal(
        "user_resumes",
        resumeId,
        JSON.stringify(
          RESUME_TEXT.split("\n").map((text, index) => ({
            id: `L${String(index + 1)}`,
            text,
          })),
        ),
      ),
      uploadedAt: clock.now().toISOString(),
    })
    .run();

  const send = fixtureSend();

  const ai = fakeAi(scores);

  const prep = createPrepService({
    ai,
    applications: applicationsService,
    clock,
    database,
    reader: createGreenhouseQuestionsReader({ send }),
    resumeText: RESUME_TEXT,
    planCache: memoryPlanCache(),
    send,
    store,
    vault,
  });

  const cards: SeededCard[] = [];

  const prepareCard = async (index: number): Promise<void> => {
    const spec = CARDS[index];

    if (spec === undefined) {
      return;
    }

    const at = clock.now().toISOString();

    minute += 1;
    const row = insertCard(context, spec, "discovered", at);

    if (spec.state === "pending") {
      cards.push({
        applicationId: row.applicationId,
        company: spec.company,
        coverLetter: null,
        emptyRequiredField: spec.questions.unknownRequired
          ? "question_11"
          : null,
        guessField: spec.questions.guess ? "question_5" : null,
        score: null,
        title: spec.title,
      });

      await prepareCard(index + 1);

      return;
    }

    const outcome = await prep.prepare(row.applicationId);

    if (outcome !== "ready") {
      throw new Error(
        `the fixture card ${spec.slug} came out ${outcome}, not ready`,
      );
    }

    const detail = applicationsService.detail(row.applicationId);

    const guess = spec.questions.guess
      ? (detail.answers.find((answer) => answer.source === "guess") ?? null)
      : null;

    cards.push({
      applicationId: row.applicationId,
      company: spec.company,
      coverLetter:
        spec.questions.letter && detail.documents.length > 0
          ? (detail.documents.find(
              (document) => document.kind === "cover_letter",
            )?.body ?? null)
          : null,
      emptyRequiredField: spec.questions.unknownRequired ? "question_11" : null,
      guessField: guess?.fieldId ?? null,
      score: detail.score,
      title: spec.title,
    });

    await prepareCard(index + 1);
  };

  await prepareCard(0);

  const needsYouSpec: CardSpec = {
    slug: "fixtureco",
    company: "Fixture Co",
    title: "Integration Engineer",
    place: "Remote",
    description: "Fixture Co runs integration tests.",
    questions: { guess: false, unknownRequired: false, letter: false },
  };

  minute += 1;

  const needsYou = insertCard(
    context,
    needsYouSpec,
    "needs_you",
    clock.now().toISOString(),
  );

  const fillingSpec: CardSpec = {
    slug: "demoworks",
    company: "Demo Works",
    title: "Backend Engineer",
    place: "Remote",
    description: "Demo Works runs a small platform team.",
    questions: { guess: false, unknownRequired: false, letter: false },
  };

  minute += 1;

  const filling = insertCard(
    context,
    fillingSpec,
    "filling",
    clock.now().toISOString(),
  );

  logger.info("m1.seed", { cards: cards.length });

  database.close();

  return {
    cards,
    close: () => {
      rmSync(directory, { force: true, recursive: true });
    },
    dbPath,
    directory,
    fillingId: filling.applicationId,
    key,
    needsYouId: needsYou.applicationId,
  };
}

/**
 * Prepares a card the seed left in discovery, using the engine's real database-backed question bank.
 * @param options The database, its key and the card slug.
 */
export async function preparePendingCard(options: {
  dbPath: string;
  key: Uint8Array;
  slug: string;
}): Promise<void> {
  const spec = CARDS.find((card) => card.slug === options.slug);

  if (spec === undefined) {
    throw new Error(`no fixture card ${options.slug}`);
  }

  const send = fixtureSend();
  const database = openEngineDatabase(options.dbPath);
  const vault = createVault(options.key);
  const realClock: Clock = { now: () => new Date() };

  const applicationsService = createApplicationService({
    clock: realClock,
    database,
    vault,
  });

  const store = createStore({
    clock: realClock,
    database,
    timeZone: "UTC",
    vault,
  });

  const prep = createPrepService({
    ai: fakeAi([100]),
    applications: applicationsService,
    clock: realClock,
    database,
    reader: createGreenhouseQuestionsReader({ send }),
    resumeText: RESUME_TEXT,
    planCache: memoryPlanCache(),
    send,
    store,
    vault,
  });

  try {
    const outcome = await prep.prepare(`app-${options.slug}`);

    if (outcome !== "ready") {
      throw new Error(`the pending card ${options.slug} came out ${outcome}`);
    }
  } finally {
    database.close();
  }
}
