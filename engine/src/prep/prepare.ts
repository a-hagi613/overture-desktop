/**
 * Preparing one job into a review card (`docs/SPEC.md` §8, §7.0 step 2).
 *
 * The steps run in the order the spec lists them: live check, form read (cached by signature), knockout flags,
 * answer plan, writing, score. Every step is a port call, so a test can run the whole pipeline against fixtures
 * with a fake transport and a fake model, and the engine wires the real ones at start-up.
 *
 * Two rules shape the result. A card is built even when a required field cannot be answered: the field is
 * highlighted and approval stays disabled. And nothing is ever guessed: when AI work cannot run, the card is
 * marked `deferred` and the row keeps whatever the facts answered.
 */

import type { Ats } from "@overture/shared/ats";
import type {
  ApplicationAnswer,
  ApplicationDocument,
} from "@overture/shared/api";
import type { NeedsYouReason } from "@overture/shared/state-machine";
import type { GuessKey } from "@overture/shared/facts";

import type { AiClient } from "../ai/client.ts";
import { checkPostingLive, readFormWithCache } from "./form-read.ts";
import type { CachedFormRead } from "./form-read.ts";
import type { FormReader } from "./form.ts";
import type { HttpSend } from "./http.ts";
import { knockoutFlags } from "./knockout.ts";
import type { KnockoutFlag } from "./knockout.ts";
import type { PlanCacheStore } from "./plan-cache.ts";
import type { QuestionBank } from "./question-bank.ts";
import { answerPlan, createAiQuestionMapper } from "./answer-plan.ts";
import type {
  AnswerPlan,
  FactSource,
  PlannedField,
  QuestionMapper,
} from "./answer-plan.ts";
import { scoreCardsDetailed } from "./score.ts";
import type { ScoreBreakdown, ScoreWorkMode } from "./score.ts";
import { writeDocument } from "./writing.ts";
import type { WritingOutcome } from "./writing.ts";

/** The job as P3 stores it, plus the posting copy prep reads. */
export interface PrepJob {
  id: string;
  ats: Ats;
  tenant: string;
  postingId: string;
  applyUrl: string;
  title: string;
  company: string;
  place: string | null;
  countryCode: string | null;
  currency: string | null;
  description: string;
  workplace: "remote" | "onsite" | "hybrid" | null;
}

/** Everything one preparation needs. */
export interface PrepareInput {
  job: PrepJob;
  facts: FactSource;
  bank: QuestionBank;
  planCache: PlanCacheStore;
  /** The ATS family's HTTP reader (§8 step 2). */
  reader: FormReader;
  /** The engine's HTTP function, used for the live check. */
  send: HttpSend;
  /** Null when AI work is unavailable: steps 4 (new questions), 5 and 6 then wait. */
  ai: AiClient | null;
  /** Overrides the batch mapper; tests use it to answer without a network. */
  mapper?: QuestionMapper | null;
  /** The user's year, passed in so the 18-or-older guess is reproducible. */
  currentYear: number;
  /** Which guesses Settings allows (§8 step 4). */
  guesses: Readonly<Record<GuessKey, boolean>>;
  /** The user's resume text, for the letter and the score. */
  resumeText: string;
  /** The user's own letter template and voice sample, when saved. */
  template: string | null;
  voice: string | null;
  /** The employers the resume names. */
  employers: readonly string[];
  /** The candidate's target line, for the score. */
  targets: string;
  /** The saved work modes, so the score prefers a stated match without hiding anything. */
  workModes?: readonly ScoreWorkMode[];
  /** Answers the user already gave on this card (`PATCH …/answers`); they are final for this application. */
  userAnswers?: ReadonlyMap<string, string>;
  /** Claims one of the day's AI scoring slots before this card is scored (issue #65); absent means no cap. */
  scoreAllowance?: { claim: () => boolean } | null;
}

/** What preparation produced for one job. */
export interface PreparedCard {
  jobId: string;
  /**
   * `skipped` when the family's form needs a tenant session that does not exist yet: prep stopped without a card
   * and the application stays `discovered` (issue #156). Every other outcome builds a card.
   */
  outcome: "ready" | "needs_you" | "closed" | "skipped";
  needsYouReason: NeedsYouReason | null;
  /** Every field with its value, source, flags and the reason it is blank. */
  fields: PlannedField[];
  /** Only the fields that have a value, in the shared answer shape `application_answers` stores. */
  answers: ApplicationAnswer[];
  documents: ApplicationDocument[];
  flags: KnockoutFlag[];
  score: number | null;
  /** The four sub-scores behind the total, when this preparation scored the card (`§8` step 6). */
  scoreBreakdown?: ScoreBreakdown | null;
  /** False while any required field is empty: the UI keeps Approve disabled (§8 step 4). */
  approvable: boolean;
  /** True when a step could not run because AI work is unavailable; the scheduler retries later. */
  deferred: boolean;
  formSignature: string | null;
  /** One line per step, for the timeline and the Health screen; never an answer value. */
  timeline: string[];
}

function unansweredCard(
  jobId: string,
  outcome: PreparedCard["outcome"],
  reason: NeedsYouReason | null,
  detail: string,
): PreparedCard {
  return {
    jobId,
    outcome,
    needsYouReason: reason,
    fields: [],
    answers: [],
    documents: [],
    flags: [],
    score: null,
    approvable: false,
    deferred: false,
    formSignature: null,
    timeline: [detail],
  };
}

/** The two uploads prep can say it has: the person's resume and a letter it wrote. */
export interface Attachables {
  resume: boolean;
  letter: boolean;
}

/**
 * Which upload a file field asks for.
 * @param label The field's label.
 * @returns `resume`, `letter`, or null for an upload prep cannot supply.
 */
function uploadKindOf(label: string): "resume" | "letter" | null {
  if (/\b(?:resume|cv|curriculum vitae)\b/iu.test(label)) {
    return "resume";
  }

  return /\bcover letter\b/iu.test(label) ? "letter" : null;
}

/**
 * Whether a required file field will have something to attach (`§8` step 4).
 * @param label The field's label.
 * @param attach What prep has: the person's resume and a letter it wrote.
 * @returns True when the adapter has a file for this field.
 */
export function uploadSatisfied(label: string, attach: Attachables): boolean {
  switch (uploadKindOf(label)) {
    case "resume": {
      return attach.resume;
    }

    case "letter": {
      return attach.letter;
    }

    default: {
      return false;
    }
  }
}

/**
 * The card's answers, as `application_answers` stores them.
 *
 * Every answered field comes through with its source. A required field the plan could not answer without guessing
 * is stored as one `blank` row: the card shows it empty and highlighted and Approve stays disabled until the person
 * fills it (`§8` step 4). A required *file* field is blank only when there is nothing to upload: the person's own
 * resume and the letter prep wrote count as attached, and any other upload asks the person instead. An optional
 * unknown field stays off the card, as before.
 * @param fields The planned fields, in form order.
 * @param attach The uploads prep has.
 * @returns The answers to store.
 */
function answersFrom(
  fields: readonly PlannedField[],
  attach: Attachables,
): ApplicationAnswer[] {
  const answers: ApplicationAnswer[] = [];

  for (const field of fields) {
    const isFile = field.field.fieldType === "file";
    const hasUpload = isFile && uploadSatisfied(field.field.label, attach);

    if (field.value === null || field.source === null) {
      if (field.field.required && !hasUpload) {
        const blank: ApplicationAnswer = {
          fieldId: field.field.fieldId,
          label: field.field.label,
          value: "",
          source: "blank",
          flagged: false,
          required: true,
        };

        if (isFile) {
          blank.fieldType = "file";
        }

        answers.push(blank);
      }

      continue;
    }

    const answer: ApplicationAnswer = {
      fieldId: field.field.fieldId,
      label: field.field.label,
      value: field.value,
      source: field.source,
      flagged: field.flagged,
      required: field.field.required,
    };

    if (isFile) {
      answer.fieldType = "file";
    }

    answers.push(answer);
  }

  return answers;
}

function withWriting(
  plan: AnswerPlan,
  outcome: WritingOutcome,
  request: AnswerPlan["needsWriting"][number],
): void {
  const index = plan.fields.findIndex(
    (field) => field.field.fieldId === request.fieldId,
  );

  const field = plan.fields[index];

  if (field === undefined) {
    return;
  }

  if (outcome.status === "written") {
    plan.fields[index] = {
      ...field,
      value: outcome.document.body,
      source: "writing",
      flagged: false,
      blocked: null,
    };

    return;
  }

  plan.fields[index] = { ...field, value: null, source: null };
}

function isApprovable(fields: readonly PlannedField[]): boolean {
  return fields.every(
    (field) =>
      // A file field is attached from the profile by P9, so it is never an empty answer.
      field.field.fieldType === "file" ||
      !field.field.required ||
      field.value !== null,
  );
}

function readStep(read: CachedFormRead, timeline: string[]): string | null {
  if (read.kind !== "questions") {
    timeline.push(`the form could not be read: ${read.detail}`);

    return read.detail;
  }

  timeline.push(
    `read ${String(read.plan.fields.length)} fields from ${read.plan.readPath}${read.cached ? " (cached)" : ""}`,
  );

  return null;
}

/**
 * Prepares one job.
 *
 * @param input The job, the user's facts, the ports and the AI client.
 * @returns The card, its flags, its score and whether AI work still has to run.
 */
export async function prepare(input: PrepareInput): Promise<PreparedCard> {
  const { job } = input;
  const timeline: string[] = [];

  const live = await checkPostingLive({ send: input.send, url: job.applyUrl });

  if (live.state === "closed") {
    return unansweredCard(
      job.id,
      "closed",
      null,
      `the posting is closed: ${live.detail}`,
    );
  }

  timeline.push(`live check: ${live.state}`);

  const read = await readFormWithCache(input.reader, input.planCache, {
    ats: job.ats,
    postingId: job.postingId,
    tenant: job.tenant,
    url: job.applyUrl,
  });

  // A tenant-session wall is not a prep error: nothing has been approved, so prep creates no account and leaves
  // the job alone (§8 step 2; issue #156). The caller keeps the application `discovered` and records the reason.
  if (read.kind === "sign_in_required") {
    timeline.push(`sign-in required: ${read.detail}`);

    return unansweredCard(job.id, "skipped", null, read.detail);
  }

  // The person must authenticate, enter a code or verify an identity before any form exists. The engine never does
  // that itself, so the job goes to Needs you with the family's own reason instead of ending as an adapter error.
  if (read.kind === "person_required") {
    timeline.push(`person needed: ${read.gate.detail}`);

    return unansweredCard(
      job.id,
      "needs_you",
      read.gate.reason,
      read.gate.detail,
    );
  }

  const readProblem = readStep(read, timeline);

  if (readProblem !== null || read.kind !== "questions") {
    return unansweredCard(
      job.id,
      "needs_you",
      "adapter_error",
      readProblem ?? "the form could not be read",
    );
  }

  const given = input.mapper;

  let mapper: QuestionMapper | null = given ?? null;

  if (given === undefined) {
    mapper = input.ai === null ? null : createAiQuestionMapper(input.ai);
  }

  const plan = await answerPlan({
    fields: read.plan.fields,
    facts: input.facts,
    bank: input.bank,
    mapper,
    job: { countryCode: job.countryCode, currency: job.currency },
    currentYear: input.currentYear,
    guesses: input.guesses,
  });

  timeline.push(
    `planned ${String(plan.fields.length)} fields, ${String(plan.fields.filter((field) => field.value !== null).length)} answered`,
  );

  if (plan.deferred) {
    timeline.push("a new question waits for AI");
  }

  const flags = knockoutFlags({
    posting: {
      title: job.title,
      description: job.description,
      workplace: job.workplace,
      countryCode: job.countryCode,
      place: job.place,
    },
    profile: {
      currentCountry: input.facts.get("current_country"),
      workAuth: input.facts.get("work_auth"),
      workAuthByCountry: scopedWorkAuth(input),
      sponsorshipRequired: countryScoped(input, "sponsorship_required"),
      securityClearance: input.facts.get("security_clearance"),
      driversLicence: input.facts.get("drivers_license"),
      certifications: input.facts.get("certifications"),
      willingRelocate: input.facts.get("willing_relocate"),
    },
  });

  if (flags.length > 0) {
    timeline.push(
      `knockout flags: ${flags.map((flag) => flag.kind).join(", ")}`,
    );
  }

  let writingFailedRequired = false;
  let writingDeferredRequired = false;
  const documents: ApplicationDocument[] = [];
  const { ai } = input;

  const writeOutcomes = await Promise.all(
    plan.needsWriting.map(async (request) => {
      if (ai === null) {
        return null;
      }

      return await writeDocument({
        ai,
        request,
        template: input.template,
        voice: input.voice,
        resume: { text: input.resumeText },
        posting: {
          title: job.title,
          company: job.company,
          description: job.description,
          language: null,
        },
        employers: input.employers,
      });
    }),
  );

  for (const [index, request] of plan.needsWriting.entries()) {
    const outcome = writeOutcomes[index];

    if (outcome === null || outcome === undefined) {
      if (request.required) {
        writingDeferredRequired = true;
      }

      continue;
    }

    withWriting(plan, outcome, request);

    if (outcome.status === "blank") {
      timeline.push(`no letter: ${outcome.reason}`);

      if (request.required) {
        writingFailedRequired = true;
      }
    } else {
      documents.push({
        kind: outcome.document.kind,
        body: outcome.document.body,
        citations: outcome.document.citations.map((citation) => ({
          resumeLineIds: [...citation.resumeLineIds],
          sentence: citation.sentence,
        })),
      });
      timeline.push(`wrote the ${outcome.document.kind.replaceAll("_", " ")}`);
    }
  }

  let score: number | null = null;
  let scoreBreakdown: ScoreBreakdown | null = null;

  if (ai === null) {
    timeline.push("no score: AI work is unavailable");
  } else {
    const scores = await scoreCardsDetailed({
      ai,
      candidate: { resume: input.resumeText, targets: input.targets },
      claim: input.scoreAllowance?.claim ?? null,
      jobs: [
        {
          id: job.id,
          title: job.title,
          company: job.company,
          location: job.place ?? "",
          description: job.description,
          workplace: job.workplace,
        },
      ],
      workModes: input.workModes ?? [],
    });

    const detail = scores.get(job.id);

    score = detail?.score ?? null;
    scoreBreakdown = detail?.breakdown ?? null;

    if (score === null) {
      timeline.push("no score this run");
    } else {
      timeline.push(`scored ${String(score)}`);
    }
  }

  const userAnswers = input.userAnswers ?? new Map<string, string>();

  for (const [index, field] of plan.fields.entries()) {
    const answer = userAnswers.get(field.field.fieldId)?.trim();

    if (answer !== undefined && answer !== "") {
      plan.fields[index] = {
        ...field,
        value: answer,
        source: "user",
        flagged: false,
        blocked: null,
      };
    }
  }

  if (writingFailedRequired && isApprovable(plan.fields)) {
    writingFailedRequired = false;
    timeline.push("the user filled the fields that needed a letter");
  }

  const approvable = isApprovable(plan.fields);

  // A retry can only change this card if a required field is waiting on AI: an unmapped question, or a
  // required letter. Optional waiting work (a score, an optional letter) leaves the card complete.
  const deferred =
    writingDeferredRequired ||
    (plan.deferred &&
      plan.fields.some(
        (field) => field.field.required && field.blocked === "unknown_required",
      ));

  return {
    jobId: job.id,
    outcome: writingFailedRequired ? "needs_you" : "ready",
    needsYouReason: writingFailedRequired ? "missing_answer" : null,
    fields: plan.fields,
    answers: answersFrom(plan.fields, {
      letter: documents.some(
        (document) =>
          document.kind === "cover_letter" || document.kind === "why_us",
      ),
      resume: input.resumeText.trim() !== "",
    }),
    documents,
    flags,
    score,
    scoreBreakdown,
    approvable,
    deferred,
    formSignature: read.signature,
    timeline,
  };
}

function countryScoped(input: PrepareInput, key: string): string | null {
  const country = input.job.countryCode;

  const scoped = country === null ? null : input.facts.scoped(key, country);

  return scoped ?? input.facts.get(key);
}

function scopedWorkAuth(input: PrepareInput): ReadonlyMap<string, string> {
  const scoped = new Map<string, string>();
  const country = input.job.countryCode;

  if (country === null) {
    return scoped;
  }

  const value = input.facts.scoped("work_auth", country);

  if (value !== null) {
    scoped.set(country, value);
  }

  return scoped;
}
