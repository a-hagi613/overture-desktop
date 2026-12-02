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

import { extractJsonObject } from "../ai/client.ts";
import type { AiClient } from "../ai/client.ts";

/** The prompt version is part of the stored score, so a prompt edit is a rescore. */
export const SCORE_SCORER_VERSION = "score-v1";

/** The blockers a posting can state. A blocker lowers a score; it never removes the card. */
export const SCORE_BLOCKERS = [
  "license_required",
  "language_required",
  "level_far_off",
  "wrong_field",
  "location_incompatible",
  "not_a_job",
] as const;

export type ScoreBlocker = (typeof SCORE_BLOCKERS)[number];

/** The longest reason a card shows; a longer one is cut, never allowed to fail the whole score. */
export const SCORE_REASON_MAX_CHARS = 110;

const scoreReplySchema = z.object({
  blockers: z.array(z.enum(SCORE_BLOCKERS)),
  level: z.union([z.literal(0), z.literal(4), z.literal(12), z.literal(20)]),
  logistics: z.union([z.literal(0), z.literal(5), z.literal(10)]),
  reasons: z.array(z.string().trim().min(1)).min(2).max(3),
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

    if (!parsed.success) {
      return null;
    }

    // The model overshoots the 110-character limit; the score is still good, so the reason is cut to fit the card.
    return {
      ...parsed.data,
      reasons: parsed.data.reasons.map((reason) =>
        reason.slice(0, SCORE_REASON_MAX_CHARS).trim(),
      ),
    };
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

blockers: list every one that applies, else []. A missing skill is never a blocker; it lowers skills. Only use these values:
- "license_required": a professional licence or certification (RN, CPA, P.Eng, security clearance) the resume does not show is required.
- "language_required": a language the candidate does not speak is required, or the posting is written in a language the candidate does not speak.
- "level_far_off": three or more levels apart.
- "wrong_field": the job is in a different field from every target role.
- "location_incompatible": the job requires presence or residency the candidate cannot meet.
- "not_a_job": talent pool, general application, test or placeholder.

reasons: 2 or 3 short sentences (max 110 characters each) for the candidate, each naming one concrete fact from the posting or resume. No praise words, no guesses.`;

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
    // The whole JSON object has to fit: 400 truncated a real reply mid-string, and a truncated reply is no score.
    // 700 still cut the wordiest replies (sales postings the model explains at length), so the budget is 1200.
    maxTokens: 1200,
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
 * @param input The AI client, the candidate and the jobs.
 * @returns A score per job the model answered. Missing jobs keep a null score and stay in the queue.
 */
export async function scoreCards(input: {
  ai: AiClient;
  candidate: ScoreCandidateInput;
  jobs: readonly ScoreJobInput[];
  /**
   * Claims one of the day's scoring slots before a card is sent (issue #65). Null or absent means no daily cap.
   */
  claim?: (() => boolean) | null;
}): Promise<Map<string, number>> {
  const scores = new Map<string, number>();
  const queue = [...input.jobs];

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
        scores.set(job.id, scoreOf(parsed));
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
