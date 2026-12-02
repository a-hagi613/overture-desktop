/**
 * Scoring the ready queue (`docs/SPEC.md` §8 step 6).
 *
 * One Haiku batch grades every `ready` card on how well the posting fits the candidate. The model returns four
 * anchored sub-scores and this module adds them, so the stored 0–100 number is computed in code. A score only
 * orders the review queue: nothing here rejects, skips or hides a job, and a card the batch did not answer keeps
 * a null score and stays in the queue.
 *
 * Ported from Overture `0f52307d:src/server/matching/{score-schema,prompts/score-v1}.ts`.
 */

import { z } from "zod";

import { extractJsonObject } from "../ai/client.ts";
import type { AiBatchRequest, AiClient } from "../ai/client.ts";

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

const scoreReplySchema = z.object({
  blockers: z.array(z.enum(SCORE_BLOCKERS)),
  level: z.union([z.literal(0), z.literal(4), z.literal(12), z.literal(20)]),
  logistics: z.union([z.literal(0), z.literal(5), z.literal(10)]),
  reasons: z.array(z.string().trim().min(1).max(110)).min(2).max(3),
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
    maxTokens: 400,
    system: SCORE_SYSTEM_PROMPT,
    user: scoreJobBlock(input.job),
  };
}

/**
 * Scores every ready card for the review queue (`§8` step 6).
 *
 * The batch route is used when the model client has one. A direct development key has no batch route at all, and a
 * batch that cannot be submitted would leave every card unscored forever, so that case falls back to one Haiku call
 * per card with the same rubric. A batch that *was* submitted and simply has no results yet is never re-asked: that
 * would pay for the same scoring twice.
 *
 * @param input The AI client, the candidate and the jobs.
 * @returns A score per job the model answered. Missing jobs keep a null score and stay in the queue.
 */
export async function scoreCards(input: {
  ai: AiClient;
  candidate: ScoreCandidateInput;
  jobs: readonly ScoreJobInput[];
}): Promise<Map<string, number>> {
  const scores = new Map<string, number>();

  if (input.jobs.length === 0) {
    return scores;
  }

  const requests = input.jobs.map((job, index) =>
    scoreRequestFor({
      customId: `score-${String(index)}`,
      candidate: input.candidate,
      job,
    }),
  );

  const batchId = await submitBatch(input.ai, requests);

  if (batchId === null) {
    return await scoreOneByOne(input);
  }

  try {
    const results = await input.ai.batchResults(batchId);

    for (const result of results) {
      if (!result.ok || result.text === null) {
        continue;
      }

      const index = Number(result.customId.replace("score-", ""));
      const job = input.jobs[index];
      const reply = parseScoreReply(result.text);

      if (job !== undefined && reply !== null) {
        scores.set(job.id, scoreOf(reply));
      }
    }
  } catch {
    // A batch that cannot be read leaves every card unscored; the queue keeps its order and nothing is skipped.
  }

  return scores;
}

/**
 * Submits the whole queue as one batch.
 * @param ai The AI client.
 * @param requests The scoring requests.
 * @returns The batch id, or null when this client cannot submit one.
 */
async function submitBatch(
  ai: AiClient,
  requests: readonly ScoreRequest[],
): Promise<string | null> {
  const members: AiBatchRequest[] = requests.map((request) => ({
    customId: request.customId,
    maxTokens: request.maxTokens,
    purpose: request.purpose,
    system: request.system,
    user: request.user,
  }));

  try {
    const submission = await ai.batch(members);

    return submission.id;
  } catch {
    return null;
  }
}

/**
 * The per-card path, for a model client without a batch route.
 * @param input The AI client, the candidate and the jobs.
 * @returns A score per job the model answered.
 */
async function scoreOneByOne(input: {
  ai: AiClient;
  candidate: ScoreCandidateInput;
  jobs: readonly ScoreJobInput[];
}): Promise<Map<string, number>> {
  const scores = new Map<string, number>();

  const scoreAt = async (index: number): Promise<void> => {
    const job = input.jobs[index];

    if (job === undefined) {
      return;
    }

    const request = scoreRequestFor({
      customId: `score-${String(index)}`,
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
      // The card keeps a null score and stays in the queue.
    }

    await scoreAt(index + 1);
  };

  await scoreAt(0);

  return scores;
}

/** One card in the review queue, ordered by score. */
export interface ReadyCard {
  id: string;
  score: number | null;
}

/**
 * Orders the ready queue by score, highest first, keeping every card.
 *
 * An unscored card sorts last, and equal scores keep their arrival order, so ordering never hides or drops a job.
 *
 * @param cards The ready cards.
 * @returns A new array, ordered.
 */
export function orderReady<T extends ReadyCard>(cards: readonly T[]): T[] {
  return cards.toSorted((left, right) => {
    if (left.score === right.score) {
      return 0;
    }

    if (left.score === null) {
      return 1;
    }

    if (right.score === null) {
      return -1;
    }

    return right.score - left.score;
  });
}
