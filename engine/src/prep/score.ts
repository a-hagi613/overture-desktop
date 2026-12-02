/**
 * Scoring the ready queue (`docs/SPEC.md` §8 step 6).
 *
 * One Haiku call per `ready` card grades how well the posting fits the candidate. The model returns four anchored
 * sub-scores and this module adds them, so the stored 0–100 number is computed in code. A score only orders the
 * review queue: nothing here rejects, skips or hides a job, and a card the model did not answer keeps a null score
 * and stays in the queue.
 *
 * Ported from Overture `0f52307d:src/server/matching/{score-schema,prompts/score-v1}.ts`.
 */

import { z } from "zod";

import {
  describePlaceIds,
  freehireCategoryName,
  isFreehireCategory,
  roleTaxonomyName,
} from "@overture/shared";

import { extractJsonObject } from "../ai/client.ts";
import type { AiClient } from "../ai/client.ts";

/** The work modes a search profile can save (SPEC §7.0). */
export type ScoreWorkMode = "remote" | "hybrid" | "onsite";

/** The saved preferences the scorer reads, in addition to the resume. */
export interface ScoreTargets {
  roles: readonly string[];
  places: readonly string[];
  workModes: readonly ScoreWorkMode[];
}

const WORK_MODE_LABEL: Readonly<Record<ScoreWorkMode, string>> = {
  hybrid: "hybrid",
  onsite: "on-site",
  remote: "remote",
};

function readableRole(role: string): string {
  return isFreehireCategory(role)
    ? freehireCategoryName(role)
    : roleTaxonomyName(role);
}

/**
 * The candidate's target line, so the model judges the posting against what the person asked for and not only the
 * resume (`docs/SPEC.md` §7.0, §7.1). Work mode is included as a preference; it never removes a posting from the
 * queue, and a posting that does not state a mode is not treated as a mismatch.
 * @param targets The saved roles, place ids and work modes.
 * @returns One line such as `roles: Backend Engineer; places: Ottawa, Canada; work modes: remote`.
 */
export function scoreTargetsLine(targets: ScoreTargets): string {
  const roles = [
    ...new Set(targets.roles.map((role) => readableRole(role).trim())),
  ].filter((role) => role !== "");

  const places = describePlaceIds(targets.places).map((place) =>
    place.meta === "" ? place.label : `${place.label}, ${place.meta}`,
  );

  const modes = [...new Set(targets.workModes)].map(
    (mode) => WORK_MODE_LABEL[mode],
  );

  return [
    roles.length === 0 ? null : `roles: ${roles.join(", ")}`,
    places.length === 0 ? null : `places: ${places.join(" or ")}`,
    modes.length === 0 ? null : `work modes: ${modes.join(", ")}`,
  ]
    .filter((part) => part !== null)
    .join("; ");
}

/** How much a posting whose stated mode matches a saved preference is lifted. */
export const WORK_MODE_MATCH_BONUS = 5;

/** How much a posting whose stated mode differs from every saved preference is lowered. */
export const WORK_MODE_MISMATCH_PENALTY = 10;

/**
 * Applies the saved work-mode preference to a model score. Only a posting that states its mode is adjusted: FreeHire
 * leaves the mode blank on most postings, and a blank must never be treated as a mismatch (`docs/SPEC.md` §7.1).
 * The score stays inside 0–100 and still only orders the review queue.
 * @param score The model's 0–100 score.
 * @param workplace The posting's stated mode, or null when it does not state one.
 * @param preferred The saved work modes; empty means no preference.
 * @returns The adjusted score.
 */
export function workModeScore(
  score: number,
  workplace: ScoreWorkMode | null,
  preferred: readonly ScoreWorkMode[],
): number {
  if (workplace === null || preferred.length === 0) {
    return score;
  }

  return preferred.includes(workplace)
    ? Math.min(100, score + WORK_MODE_MATCH_BONUS)
    : Math.max(0, score - WORK_MODE_MISMATCH_PENALTY);
}

/**
 * The prompt version, bumped when the prompt changes, so a score can be told apart from one under another rubric.
 * `score-v2` asks for the four numbers only: no prose, so the reply is a few dozen tokens and cannot be cut short.
 */
export const SCORE_SCORER_VERSION = "score-v2";

/**
 * The reply: four anchored numbers and nothing else. The 0–100 score is added in code (`scoreOf`), the model never
 * returns an overall number, and prose the product does not use is not asked for. Unknown keys are ignored, so an
 * older prompt's reply still scores.
 */
const scoreReplySchema = z.object({
  level: z.union([z.literal(0), z.literal(4), z.literal(12), z.literal(20)]),
  logistics: z.union([z.literal(0), z.literal(5), z.literal(10)]),
  role_fit: z.union([
    z.literal(0),
    z.literal(15),
    z.literal(30),
    z.literal(40),
  ]),
  skills: z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30)]),
});

export type ScoreReply = z.output<typeof scoreReplySchema>;

/**
 * Validates one model reply before anything is stored.
 * @param text The reply's text block.
 * @returns The parsed score, or null when the reply does not match the schema.
 */
export function parseScoreReply(text: string | null): ScoreReply | null {
  if (text === null) {
    return null;
  }

  const json = extractJsonObject(text);

  if (json === null) {
    return null;
  }

  try {
    const parsed = scoreReplySchema.safeParse(JSON.parse(json));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Adds the four sub-scores. The model never returns an overall number, so this is the only place one exists.
 * @param reply A validated reply.
 * @returns The 0–100 score.
 */
export function scoreOf(
  reply: Pick<ScoreReply, "role_fit" | "skills" | "level" | "logistics">,
): number {
  return reply.role_fit + reply.skills + reply.level + reply.logistics;
}

const RUBRIC = `You score how well ONE job posting fits ONE candidate, for a job-application service.
Score the job on its own. Use only facts in the resume and the posting.

Return four sub-scores using these anchors exactly:
role_fit (0/15/30/40): 40 = same role and domain as the candidate's recent work; 30 = same role family, adjacent focus; 15 = transferable but a different role; 0 = different field.
skills (0/10/20/30): give the top value only when the resume explicitly shows it; when unsure, use the middle anchor. How many of the posting's MUST-HAVE requirements the resume shows. 30 = all; 20 = most; 10 = some; 0 = few or none. Nice-to-haves do not count. If the posting lists no requirements, give 20.
level (0/4/12/20): 20 = years and scope match; 12 = one level off; 4 = two levels off; 0 = three or more levels off.
logistics (0/5/10): a remote role that names a country, state or region is open only there. 10 = location, language and work authorisation all fit; 5 = unclear; 0 = a stated requirement the candidate does not meet.

A professional licence or certification the resume does not show lowers skills. A job in a different field is role_fit 0.

Return only the object, with four keys and no other text:
{"role_fit":0,"skills":0,"level":0,"logistics":0}`;

/** The scoring prompt, exactly the v1 rubric. */
export const SCORE_SYSTEM_PROMPT = RUBRIC;

/** The candidate half, which an Anthropic prompt cache can reuse across jobs. */
export interface ScoreCandidateInput {
  resume: string;
  targets: string;
}

/** The job half, which changes on every call. */
export interface ScoreJobInput {
  id: string;
  title: string;
  company: string;
  location: string;
  description: string;
  /** The posting's stated work mode, or null when the source does not say. */
  workplace?: ScoreWorkMode | null;
}

/**
 * Builds the candidate prefix.
 * @param candidate The resume text and the target line.
 * @returns The text that precedes the job on every call.
 */
export function scoreCandidatePrefix(candidate: ScoreCandidateInput): string {
  return `CANDIDATE RESUME:\n${candidate.resume}\n\nCANDIDATE TARGETS:\n${candidate.targets}`;
}

/**
 * Builds the job block.
 * @param job The posting's display fields and description.
 * @returns The per-call user text.
 */
export function scoreJobBlock(job: ScoreJobInput): string {
  return `JOB:\n${job.title}\n${job.company}\n${job.location}\n\n${job.description}`;
}

/** One scoring request, ready for the batch client. */
export interface ScoreRequest {
  customId: string;
  purpose: "prep_score";
  maxTokens: number;
  system: string;
  user: string;
  cachePrefix: string;
}

/**
 * One scoring request: the v1 system prompt, the candidate prefix, then the job.
 * @param input The custom id, the candidate and the job.
 * @returns The request the batch sends.
 */
export function scoreRequestFor(input: {
  customId: string;
  candidate: ScoreCandidateInput;
  job: ScoreJobInput;
}): ScoreRequest {
  return {
    cachePrefix: scoreCandidatePrefix(input.candidate),
    customId: input.customId,
    purpose: "prep_score",
    // Four numbers are ~40 tokens. 1200 gave the wordy prose replies room and they still ran out; with no prose
    // asked for, 400 is ample and a truncated reply (which is no score) stops being possible.
    maxTokens: 400,
    system: SCORE_SYSTEM_PROMPT,
    user: scoreJobBlock(input.job),
  };
}

/**
 * How many scoring calls may be in flight at once. Prep prepares a few cards per wake and a backfill can prepare
 * many, so the calls run in parallel without turning one wake into a burst the model refuses.
 */
export const SCORE_CONCURRENCY = 3;

/** How many unscored ready cards one retry pass re-asks the model about. */
export const SCORE_RETRIES_PER_PASS = 5;

/** The four sub-scores the scorer adds up, as the Matches table shows them. */
export interface ScoreBreakdown {
  roleFit: number;
  skills: number;
  level: number;
  logistics: number;
}

/** One card's score and the sub-scores it was added from. */
export interface ScoreDetail {
  score: number;
  breakdown: ScoreBreakdown;
}

/**
 * Scores every ready card for the review queue (`§8` step 6).
 *
 * One Haiku call per card, in parallel up to `SCORE_CONCURRENCY`, so a card is ready with its score in the same
 * preparation that built it. A call that fails leaves that card's score null and the card reviewable; the next
 * preparation pass asks again. A spent monthly budget pauses every later call, because the client refuses them.
 *
 * Owner-approved deviation from §8 step 6, which says "Haiku batch": no Anthropic batch is submitted, because a
 * batch answers hours later and the card has to be reviewable at once.
 *
 * This variant keeps the four sub-scores beside the total, so the Matches table can show them; `scoreCards`
 * remains the plain-number door older callers use.
 *
 * @param input The AI client, the candidate and the jobs.
 * @returns A score and its breakdown per job the model answered. Missing jobs keep a null score.
 */
export async function scoreCardsDetailed(input: {
  ai: AiClient;
  candidate: ScoreCandidateInput;
  jobs: readonly ScoreJobInput[];
  /** The saved work modes, so a stated matching mode sorts higher and a stated different one lower. */
  workModes?: readonly ScoreWorkMode[];
  /**
   * Claims one of the day's scoring slots before a card is sent (issue #65). Null or absent means no daily cap.
   */
  claim?: (() => boolean) | null;
}): Promise<Map<string, ScoreDetail>> {
  const scores = new Map<string, ScoreDetail>();
  const queue = [...input.jobs];
  const workModes = input.workModes ?? [];

  const askOne = async (job: ScoreJobInput): Promise<void> => {
    const request = scoreRequestFor({
      customId: `score-${job.id}`,
      candidate: input.candidate,
      job,
    });

    try {
      const reply = await input.ai.message({
        maxTokens: request.maxTokens,
        purpose: request.purpose,
        system: request.system,
        user: `${request.cachePrefix}\n\n${request.user}`,
      });

      const parsed = parseScoreReply(reply.text);

      if (parsed !== null) {
        scores.set(job.id, {
          breakdown: {
            level: parsed.level,
            logistics: parsed.logistics,
            roleFit: parsed.role_fit,
            skills: parsed.skills,
          },
          score: workModeScore(
            scoreOf(parsed),
            job.workplace ?? null,
            workModes,
          ),
        });
      }
    } catch {
      // A card the model could not grade keeps a null score and stays in the queue; the next pass asks again.
    }
  };

  const worker = async (): Promise<void> => {
    // The budget is checked before every call, so a 429 stops the rest of this pass instead of repeating it.
    if (input.ai.pauseState().paused) {
      return;
    }

    const job = queue.shift();

    if (job === undefined) {
      return;
    }

    if (input.claim !== undefined && input.claim !== null && !input.claim()) {
      // Today's scoring allowance is spent: leave the card unscored and in the queue for another day.
      queue.unshift(job);

      return;
    }

    await askOne(job);
    await worker();
  };

  await Promise.all(
    Array.from({ length: Math.min(SCORE_CONCURRENCY, queue.length) }, worker),
  );

  return scores;
}

/**
 * Scores every ready card for the review queue (`§8` step 6), returning only the totals.
 *
 * @param input The AI client, the candidate and the jobs.
 * @returns A score per job the model answered. Missing jobs keep a null score and stay in the queue.
 */
export async function scoreCards(input: {
  ai: AiClient;
  candidate: ScoreCandidateInput;
  jobs: readonly ScoreJobInput[];
  workModes?: readonly ScoreWorkMode[];
  claim?: (() => boolean) | null;
}): Promise<Map<string, number>> {
  const details = await scoreCardsDetailed(input);

  return new Map([...details].map(([id, detail]) => [id, detail.score]));
}

/** One card in the review queue, ordered by score. */
export interface ReadyCard {
  id: string;
  score: number | null;
  /** When the posting went up; breaks a tie so equally scored cards show the freshest first. */
  postedAt?: string | null;
}

function postedAtOf(card: ReadyCard): number {
  const at =
    card.postedAt === undefined || card.postedAt === null
      ? Date.parse("")
      : Date.parse(card.postedAt);

  return Number.isFinite(at) ? at : 0;
}

/**
 * Orders the ready queue: highest score first, unscored cards last, and a tie by the newest posting.
 *
 * An unscored card is never hidden or dropped; it sorts after the scored ones until a later pass grades it (`§8`
 * step 6). Equal scores and equal dates keep their arrival order.
 *
 * @param cards The ready cards.
 * @returns A new array, ordered.
 */
export function orderReady<T extends ReadyCard>(cards: readonly T[]): T[] {
  return cards.toSorted((left, right) => {
    if (left.score !== right.score) {
      if (left.score === null) {
        return 1;
      }

      if (right.score === null) {
        return -1;
      }

      return right.score - left.score;
    }

    return postedAtOf(right) - postedAtOf(left);
  });
}
