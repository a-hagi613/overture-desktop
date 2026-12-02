/**
 * The P4 preparation seam (`docs/SPEC.md` §7.0 step 2, §8).
 *
 * The scheduler and the onboarding Start action call `prepare(applicationId)`. This module loads the job, the
 * user's confirmed facts and resume, reads the family's form through the reader prep was given (Greenhouse's
 * questions API, or a hosted board's posting URL), runs the pure `prepare()` pipeline and stores the card's
 * answers, documents and score before moving the application to `ready` or `needs_you`.
 */

import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import type { QuestionBank } from "./question-bank.ts";
import { databaseQuestionBank } from "./question-bank.ts";
import {
  SCORE_RETRIES_PER_PASS,
  scoreCardsDetailed,
  scoreTargetsLine,
} from "./score.ts";
import type { ScoreBreakdown } from "./score.ts";
import { createScoreAllowance } from "./score-allowance.ts";
import type { ScoreAllowance } from "./score-allowance.ts";
import type { DiscoveryQueue } from "./discovery.ts";
import { createDiscoveryQueue } from "./discovery.ts";
import { readStoredResume } from "./stored-resume.ts";
import type { PlanCacheStore } from "./plan-cache.ts";
import { memoryPlanCache } from "./plan-cache.ts";
import type { FormReader } from "./form.ts";
import { readerSupports } from "./form.ts";
import type { HttpSend } from "./http.ts";
import type { Logger } from "../obs/logger.ts";
import { prepare } from "./prepare.ts";
import type { PrepareInput } from "./prepare.ts";
import { createFactSource } from "./answer-plan.ts";
import type { QuestionMapper } from "./answer-plan.ts";
import type { AiClient } from "../ai/client.ts";
import type { ApplicationService } from "../core/applications.ts";
import type { Clock } from "../core/clock.ts";
import type { EngineStore } from "../core/store.ts";
import { replaceAnswers, replaceDocuments } from "../core/answers.ts";
import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { PrepService, PrepareResult } from "../core/services.ts";
import { ATS_VALUES } from "@overture/shared/ats";
import type { Ats } from "@overture/shared/ats";
import {
  applications,
  companies,
  events,
  facts,
  jobs,
  postings,
} from "@overture/shared/db/desktop-schema";
import {
  isCountryScopedFactKey,
  isCurrencyScopedFactKey,
} from "@overture/shared/facts";
import type { GuessKey } from "@overture/shared/facts";

/**
 * How many discovered jobs one `prepareNext` call may claim.
 *
 * A claimed job that yields no card (a tenant session wall, a closed posting) must not end the wake, or a run of
 * such jobs would keep every other family from being prepared; the cap keeps one call bounded.
 */
export const JOBS_PER_CALL = 5;

/** Everything the prep seam needs; the reader, transport and AI client are injectable for tests. */
export interface PrepServiceDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
  applications: ApplicationService;
  store: EngineStore;
  ai: AiClient | null;
  /** The ATS form reader; the engine passes the family reader set (Greenhouse plus the URL-addressed boards). */
  reader: FormReader;
  /** The HTTP function the live check uses. */
  send: HttpSend;
  mapper?: QuestionMapper | null;
  questionBank?: QuestionBank;
  planCache?: PlanCacheStore;
  currentYear?: number;
  /** The daily scoring allowance; tests can supply a deterministic one. */
  scoreAllowance?: ScoreAllowance;
  /** The user's resume text; defaults to the newest stored resume, or empty. */
  resumeText?: string;
  /** The jobs still waiting for a card; defaults to the database-backed queue. */
  discovery?: DiscoveryQueue;
  /** Where prep records a value-free reason line; the engine passes its logger. */
  logger?: Pick<Logger, "info">;
  /** Counts a family whose form needs a tenant session, so Health shows it (issue #156). */
  health?: { recordSignInRequired: (ats: Ats) => void };
}

interface JobRow {
  id: string;
  ats: string;
  tenant: string;
  postingId: string;
  applyUrl: string;
  companyId: string | null;
  title: string;
  place: string | null;
}

/** The posting copy prep reads from the stored FreeHire payload (`§8` step 3, 5 and 6). */
const PostingCopySchema = z
  .object({
    countries: z.array(z.string()).nullish(),
    description: z.string().nullish(),
    enrichment: z
      .object({ salary_currency: z.string().nullish() })
      .loose()
      .nullish(),
    work_mode: z.enum(["remote", "hybrid", "onsite"]).nullish(),
  })
  .loose();

interface PostingCopy {
  countryCode: string | null;
  currency: string | null;
  description: string;
  workplace: "remote" | "onsite" | "hybrid" | null;
}

/**
 * Reads the newest stored posting for a job, so prep scores and scans the real copy.
 * @param dependencies The database.
 * @param jobId The job.
 * @returns The description, workplace, country and currency, or empty defaults.
 */
function postingCopyOf(
  dependencies: PrepServiceDependencies,
  jobId: string,
): PostingCopy {
  const row = dependencies.database.db
    .select()
    .from(postings)
    .where(eq(postings.jobId, jobId))
    .orderBy(desc(postings.fetchedAt))
    .get();

  const fallback: PostingCopy = {
    countryCode: null,
    currency: null,
    description: "",
    workplace: null,
  };

  if (row === undefined) {
    return fallback;
  }

  try {
    const parsed = PostingCopySchema.parse(JSON.parse(row.raw));

    return {
      countryCode: parsed.countries?.[0]?.toUpperCase() ?? null,
      currency: parsed.enrichment?.salary_currency ?? null,
      description: parsed.description ?? "",
      workplace: parsed.work_mode ?? null,
    };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return fallback;
    }

    throw error;
  }
}

function loadJob(
  dependencies: PrepServiceDependencies,
  jobId: string,
): JobRow | null {
  const row = dependencies.database.db
    .select()
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .get();

  if (row === undefined) {
    return null;
  }

  return {
    applyUrl: row.applyUrl,
    ats: row.ats,
    companyId: row.companyId,
    id: row.id,
    place: row.place,
    postingId: row.postingId,
    tenant: row.tenant,
    title: row.title,
  };
}

function companyNameOf(
  dependencies: PrepServiceDependencies,
  companyId: string | null,
  fallback: string,
): string {
  if (companyId === null) {
    return fallback;
  }

  return (
    dependencies.database.db
      .select()
      .from(companies)
      .where(eq(companies.id, companyId))
      .get()?.name ?? fallback
  );
}

function factSources(dependencies: PrepServiceDependencies) {
  const values: Record<string, string> = {};
  const scoped = new Map<string, string>();

  for (const row of dependencies.database.db.select().from(facts).all()) {
    const separator = row.key.indexOf(":");
    const base = separator === -1 ? row.key : row.key.slice(0, separator);
    const value = dependencies.vault.open("facts", row.key, row.value);

    if (
      separator > 0 &&
      (isCountryScopedFactKey(base) || isCurrencyScopedFactKey(base))
    ) {
      scoped.set(
        `${base}:${row.key.slice(separator + 1).toUpperCase()}`,
        value,
      );

      continue;
    }

    if (separator === -1) {
      values[row.key] = value;
    }
  }

  return { scoped, values };
}

function guessesOf(store: EngineStore): Record<GuessKey, boolean> {
  const whitelist = store.getSettings().guessWhitelist;

  return {
    age_18_plus: whitelist.age18Plus,
    how_did_you_hear: whitelist.howDidYouHear,
    preferred_name: whitelist.preferredName,
  };
}

/**
 * Records a card's four sub-scores beside its total (`§8` step 6).
 *
 * The Matches table reads them without a second scoring call. The event holds numbers only; it never carries an
 * answer, a resume line or a prompt, so the timeline and the diagnostics bundle stay value-free.
 *
 * @param dependencies The database and clock.
 * @param applicationId The card the score belongs to.
 * @param breakdown The four sub-scores the model returned.
 */
function recordScoreBreakdown(
  dependencies: Pick<PrepServiceDependencies, "clock" | "database">,
  applicationId: string,
  breakdown: ScoreBreakdown,
): void {
  dependencies.database.db
    .insert(events)
    .values({
      applicationId,
      at: dependencies.clock.now().toISOString(),
      data: JSON.stringify(breakdown),
      kind: "prep.score",
    })
    .run();
}

/**
 * Builds the preparation seam over the engine's database and ports.
 * @param dependencies The database, services and ports.
 * @returns The `prepare(applicationId)` operation the scheduler uses.
 */
export function createPrepService(
  dependencies: PrepServiceDependencies,
): PrepService {
  const bank =
    dependencies.questionBank ??
    databaseQuestionBank({
      database: dependencies.database,
      vault: dependencies.vault,
    });

  const planCache = dependencies.planCache ?? memoryPlanCache();

  const discovery =
    dependencies.discovery ??
    createDiscoveryQueue({
      database: dependencies.database,
      families: ATS_VALUES.filter((ats) =>
        readerSupports(dependencies.reader, ats),
      ),
    });

  const currentYear =
    dependencies.currentYear ?? dependencies.clock.now().getUTCFullYear();

  const scoreAllowance =
    dependencies.scoreAllowance ??
    createScoreAllowance({
      clock: dependencies.clock,
      database: dependencies.database,
      limit: () => dependencies.store.getSettings().scoreDailyLimit,
    });

  function resumeText(): string {
    return (
      dependencies.resumeText ??
      readStoredResume({
        database: dependencies.database,
        vault: dependencies.vault,
      })?.text ??
      ""
    );
  }

  /**
   * The active search profile as the scorer reads it: readable roles and places, plus the saved work modes. A card
   * is never hidden by this; it only orders the review queue (`docs/SPEC.md` §7.1, §8 step 6).
   * @returns The candidate target line and the saved work modes.
   */
  function scorePreferences() {
    const profiles = dependencies.store.getSearchProfiles();

    const profile =
      profiles.find((candidate) => candidate.active) ?? profiles[0];

    if (profile === undefined) {
      return { targets: "", workModes: [] };
    }

    return {
      targets: scoreTargetsLine({
        places: profile.places,
        roles: profile.titles,
        workModes: profile.workModes,
      }),
      workModes: [...profile.workModes],
    };
  }

  const prepareApplication = async (
    applicationId: string,
  ): Promise<PrepareResult> => {
    const application = dependencies.database.db
      .select()
      .from(applications)
      .where(eq(applications.id, applicationId))
      .get();

    if (application === undefined) {
      return "skipped";
    }

    if (
      application.state !== "discovered" &&
      application.state !== "prepping"
    ) {
      return "skipped";
    }

    const job = loadJob(dependencies, application.jobId);

    const ats =
      job === null
        ? undefined
        : ATS_VALUES.find((candidate) => candidate === job.ats);

    if (job === null || ats === undefined) {
      return "skipped";
    }

    if (!readerSupports(dependencies.reader, ats)) {
      return "skipped";
    }

    const factValues = factSources(dependencies);
    const copy = postingCopyOf(dependencies, job.id);
    const scorePrefs = scorePreferences();

    const input: PrepareInput = {
      ai: dependencies.ai,
      bank,
      currentYear,
      employers: [],
      facts: createFactSource(factValues),
      guesses: guessesOf(dependencies.store),
      job: {
        applyUrl: job.applyUrl,
        ats,
        company: companyNameOf(dependencies, job.companyId, job.tenant),
        countryCode: copy.countryCode,
        currency: copy.currency,
        description: copy.description,
        id: job.id,
        place: job.place,
        postingId: job.postingId,
        tenant: job.tenant,
        title: job.title,
        workplace: copy.workplace,
      },
      mapper: dependencies.mapper ?? null,
      planCache,
      reader: dependencies.reader,
      resumeText: resumeText(),
      send: dependencies.send,
      scoreAllowance,
      targets: scorePrefs.targets,
      template: null,
      userAnswers: new Map(),
      voice: null,
      workModes: scorePrefs.workModes,
    };

    let card;

    /**
     * Enters `prepping` for a job that is about to become a card (§6).
     *
     * The transition waits for the read: a family whose form needs a tenant session stops before this and leaves
     * the application `discovered`, so no card and no account ever exists (issue #156).
     */
    const enterPrepping = () => {
      if (application.state !== "discovered") {
        return;
      }

      dependencies.applications.transition(applicationId, {
        summary: "prep started",
        to: "prepping",
      });
    };

    try {
      card = await prepare(input);
    } catch (error) {
      if (error instanceof Error) {
        enterPrepping();
        dependencies.applications.transition(applicationId, {
          context: { needsYouReason: "adapter_error" },
          summary: "the form reader failed",
          to: "needs_you",
        });

        return "needs_you";
      }

      throw error;
    }

    // Nothing has been approved yet, so prep never creates the tenant account a session-gated form would need:
    // it leaves the job `discovered`, logs a value-free reason and counts it on Health (issue #156).
    if (card.outcome === "skipped") {
      dependencies.health?.recordSignInRequired(ats);
      dependencies.logger?.info("prep.signin_required", {
        ats,
        tenant: job.tenant,
      });

      return "skipped";
    }

    enterPrepping();

    replaceAnswers(dependencies, applicationId, card.answers);
    replaceDocuments(dependencies, applicationId, card.documents);

    // The knockout scan is part of what the card shows (§8 step 3, §9). It is recorded beside the card's
    // answers so the timeline and every later read see the same flags, and it never changes the state.
    dependencies.database.db
      .insert(events)
      .values({
        applicationId,
        at: dependencies.clock.now().toISOString(),
        kind: "prep.card",
        data: JSON.stringify({ flags: card.flags }),
      })
      .run();

    if (card.score !== null) {
      dependencies.database.db
        .update(applications)
        .set({ score: Math.round(card.score) })
        .where(eq(applications.id, applicationId))
        .run();

      if (card.scoreBreakdown !== undefined && card.scoreBreakdown !== null) {
        recordScoreBreakdown(dependencies, applicationId, card.scoreBreakdown);
      }
    }

    if (card.outcome === "closed") {
      dependencies.applications.transition(applicationId, {
        summary: "the posting is closed at prep",
        to: "closed",
      });

      return "skipped";
    }

    if (card.outcome === "needs_you") {
      dependencies.applications.transition(applicationId, {
        context: { needsYouReason: card.needsYouReason ?? "missing_answer" },
        summary: "prep needs the user",
        to: "needs_you",
      });

      return "needs_you";
    }

    dependencies.applications.transition(applicationId, {
      summary: `prepared ${String(card.answers.length)} answers`,
      to: "ready",
    });

    return "ready";
  };

  /**
   * Claims the newest job that has no application yet and prepares it (`§7.3`, §8).
   *
   * Nothing else creates an application, so this is what turns a search into cards. A job that produced no card
   * (a session-gated family, a closed posting) does not end the wake: the next waiting job is tried, up to
   * {@link JOBS_PER_CALL}, so one family's session wall cannot starve every other family's prep (issue #156).
   * @returns What the card became, or `skipped` when no job is waiting.
   */
  const prepareNext = async (): Promise<PrepareResult> => {
    const claimNext = async (attempt: number): Promise<PrepareResult> => {
      if (attempt >= JOBS_PER_CALL) {
        return "skipped";
      }

      const job = discovery.next();

      if (job === null) {
        return "skipped";
      }

      const applicationId = discovery.claim(
        job.id,
        dependencies.clock.now().toISOString(),
      );

      if (applicationId === null) {
        return await claimNext(attempt + 1);
      }

      const result = await prepareApplication(applicationId);

      return result === "skipped" ? await claimNext(attempt + 1) : result;
    };

    return await claimNext(0);
  };

  /**
   * Re-asks the model for the ready cards a failed call left unscored (`§8` step 6). Scoring only orders the review
   * queue, so a card is reviewable meanwhile; this is the retry, not a second pass over scored cards.
   * @returns How many cards were scored.
   */
  const scoreUnscored = async (): Promise<number> => {
    if (dependencies.ai === null || dependencies.ai.pauseState().paused) {
      return 0;
    }

    const unscored = dependencies.database.db
      .select({ id: applications.id, jobId: applications.jobId })
      .from(applications)
      .where(and(eq(applications.state, "ready"), isNull(applications.score)))
      .limit(SCORE_RETRIES_PER_PASS)
      .all();

    if (unscored.length === 0) {
      return 0;
    }

    const scorePrefs = scorePreferences();

    const scoreInputs = unscored.flatMap((row) => {
      const job = loadJob(dependencies, row.jobId);

      if (job === null) {
        return [];
      }

      const copy = postingCopyOf(dependencies, job.id);

      return [
        {
          id: row.id,
          job: {
            company: companyNameOf(dependencies, job.companyId, job.tenant),
            // The same posting copy the first pass scored, so a retry grades the same job, not a bare title.
            description: copy.description,
            id: row.id,
            location: job.place ?? "",
            title: job.title,
            workplace: copy.workplace,
          },
        },
      ];
    });

    const scores = await scoreCardsDetailed({
      ai: dependencies.ai,
      candidate: { resume: resumeText(), targets: scorePrefs.targets },
      claim: () => scoreAllowance.claim(),
      jobs: scoreInputs.map((entry) => entry.job),
      workModes: scorePrefs.workModes,
    });

    for (const entry of scoreInputs) {
      const detail = scores.get(entry.id);

      if (detail === undefined) {
        continue;
      }

      dependencies.database.db
        .update(applications)
        .set({ score: Math.round(detail.score) })
        .where(eq(applications.id, entry.id))
        .run();

      recordScoreBreakdown(dependencies, entry.id, detail.breakdown);
    }

    return scores.size;
  };

  return { prepare: prepareApplication, prepareNext, scoreUnscored };
}
