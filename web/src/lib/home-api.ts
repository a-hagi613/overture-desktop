/**
 * Engine-backed Home adapter (`GET /api/v1/dashboard`, `docs/SPEC.md` §9).
 *
 * The dashboard holds today's counts, sending state, setup and the three per-local-day chart ranges. The plan and
 * its quota come from `GET /api/v1/me`. Neither holds replies, interviews, check-ins or an inbox, so those rows are
 * empty and the screen shows its own empty state. The engine also has no pause/resume route, which `useRunning`
 * reports instead of pretending.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { DashboardResponseSchema, MeResponseSchema } from "@overture/shared";
import type { MeResponse } from "@overture/shared";

import { planQuotaOf } from "./billing-api.ts";

import type { EngineClient } from "./engine-client.ts";
import { engineClient } from "./engine.ts";

export const PAUSE_REASONS = [
  "user",
  "onboarding",
  "no_resume",
  "plan_ended",
  "payment_failed",
  "suspended",
  "no_mailbox",
] as const;

export type PauseReason = (typeof PAUSE_REASONS)[number];

const chartSchema = z.object({
  labels: z.array(z.string()),
  per: z.enum(["day", "week"]),
  points: z.array(z.object({ at: z.number(), count: z.number() })),
});

const rangeSchema = z.object({
  applicationsSent: z.number(),
  chart: chartSchema,
  interviewsBooked: z.number(),
  replies: z.number(),
  sentDelta: z.number(),
});

const reviewRowSchema = z.object({
  companyCount: z.number(),
  companies: z.array(z.string()),
  id: z.string(),
  prompt: z.string(),
  unlocked: z.number(),
});

const inboxRowSchema = z.object({
  at: z.number(),
  company: z.string(),
  detail: z.string().nullable(),
  id: z.string(),
  kind: z.string(),
  text: z.string(),
  threadId: z.string(),
  unread: z.boolean(),
});

const inProgressRowSchema = z.object({
  company: z.string(),
  id: z.string(),
  sendsAt: z.number().nullable(),
  status: z.enum(["preparing", "approved", "sending", "confirming"]),
  title: z.string(),
});

const newMatchRowSchema = z.object({
  company: z.string(),
  id: z.string(),
  location: z.string().nullable(),
  score: z.number().nullable(),
  title: z.string(),
});

const checkinSchema = z.object({
  applicationId: z.string(),
  company: z.string(),
  days: z.number(),
  dueAt: z.number(),
  id: z.string(),
  sentAt: z.number(),
  title: z.string(),
});

const homeResponseSchema = z.object({
  activity: z.object({
    failed: z.array(
      z.object({
        applyUrl: z.string().nullable(),
        at: z.number(),
        company: z.string(),
        id: z.string(),
        reason: z.string(),
        title: z.string(),
      }),
    ),
    sent: z.array(
      z.object({
        at: z.number(),
        company: z.string(),
        id: z.string(),
        status: z.enum(["sent", "confirming"]),
        title: z.string(),
      }),
    ),
  }),
  applicationsLeft: z.number(),
  checkInDue: z.number(),
  checkIns: z.array(checkinSchema),
  dailyCap: z.number(),
  endingGrant: z
    .object({ applicationsLeft: z.number(), expiresAt: z.number() })
    .nullable(),
  inProgress: z.object({
    items: z.array(inProgressRowSchema),
    total: z.number(),
  }),
  newMatches: z.object({
    items: z.array(newMatchRowSchema),
    total: z.number(),
  }),
  nextSendAt: z.number().nullable(),
  now: z.number(),
  pauseReason: z.enum(PAUSE_REASONS).nullable(),
  planApplications: z.number(),
  planKind: z.enum(["month", "none", "trial", "week"]),
  /** Whether the plan fields are real numbers, the unlimited owner plan, or could not be read. */
  planState: z.enum(["counted", "owner", "unavailable"]),
  queue: z.object({
    position: z.number().nullable(),
    sendAt: z.number().nullable(),
  }),
  queued: z.number(),
  ready: z.object({
    approved: z.number(),
    companies: z.array(z.string()),
    ready: z.number(),
  }),
  ranges: z.object({
    "7D": rangeSchema,
    "30D": rangeSchema,
    "90D": rangeSchema,
  }),
  recentInbox: z.array(inboxRowSchema),
  remainingToday: z.number(),
  reviews: z.object({
    applications: z.number(),
    list: z.array(reviewRowSchema),
    total: z.number(),
  }),
  running: z.boolean(),
  sentToday: z.number(),
  strengthen: z.object({ missing: z.number() }).nullable(),
  timeZone: z.string(),
  trialUsed: z.boolean(),
});

export type HomeResponse = z.infer<typeof homeResponseSchema>;

export type HomeCheckin = z.infer<typeof checkinSchema>;

export type HomeRange = z.infer<typeof rangeSchema>;

export type HomeRangeKey = keyof HomeResponse["ranges"];

export type HomeReviewRow = z.infer<typeof reviewRowSchema>;

export type HomeInboxRow = z.infer<typeof inboxRowSchema>;

export type HomeActivitySentRow = HomeResponse["activity"]["sent"][number];

export type HomeActivityFailedRow = HomeResponse["activity"]["failed"][number];

export type HomeInProgressRow = z.infer<typeof inProgressRowSchema>;

export type HomeNewMatchRow = z.infer<typeof newMatchRowSchema>;

export type HomePauseReason = HomeResponse["pauseReason"];

/**
 * Turns the engine's pause reason into Overture's words.
 * @param running Whether the engine is sending.
 * @param reason The dashboard's reason.
 * @returns Overture's pause reason.
 */
export function pauseReasonOf(
  running: boolean,
  reason: "setup" | "daily_limit" | null,
): PauseReason | null {
  if (running) {
    return null;
  }

  if (reason === "setup") {
    return "onboarding";
  }

  if (reason === "daily_limit") {
    return "suspended";
  }

  return "user";
}

/**
 * Turns one local-day point into the chart's epoch and count.
 * @param point The dashboard point, keyed by `YYYY-MM-DD`.
 * @returns The chart point at local noon, so a daylight-saving change cannot move the day.
 */
function chartPointOf(point: { day: string; confirmed: number; sent: number }) {
  return { at: Date.parse(`${point.day}T12:00:00`), count: point.sent };
}

/**
 * Builds one Overture Home range from one dashboard range.
 * @param range The dashboard's range.
 * @returns The Home range.
 */
export function homeRangeOf(range: {
  days: number;
  points: { day: string; confirmed: number; sent: number }[];
}): HomeRange {
  const applicationsSent = range.points.reduce(
    (sum, point) => sum + point.sent,
    0,
  );

  return {
    applicationsSent,
    chart: {
      labels: range.points.map((point) => point.day),
      per: "day",
      points: range.points.map(chartPointOf),
    },
    interviewsBooked: 0,
    replies: 0,
    sentDelta: 0,
  };
}

type Dashboard = z.infer<typeof DashboardResponseSchema>;

/**
 * The plan fields of Home. Without an account answer nothing is claimed about the plan.
 * @param me The account answer, or null when it could not be read.
 * @returns The plan fields.
 */
function homePlanOf(me: MeResponse | null) {
  if (me === null) {
    return {
      applicationsLeft: 0,
      planApplications: 0,
      planKind: "none" as const,
      planState: "unavailable" as const,
      trialUsed: false,
    };
  }

  const { unlimited, ...quota } = planQuotaOf(me.plan, me);

  return {
    ...quota,
    planState: unlimited ? ("owner" as const) : ("counted" as const),
    trialUsed: quota.planKind === "trial" && quota.applicationsLeft === 0,
  };
}

/**
 * Maps the dashboard answer to the shape the copied Home screen reads.
 * @param dashboard The engine's dashboard.
 * @param me The account answer, or null when it could not be read.
 * @returns The Home response, with honest empties for data the desktop does not hold.
 */
export function homeResponseOf(
  dashboard: Dashboard,
  me: MeResponse | null = null,
): HomeResponse {
  return homeResponseSchema.parse({
    activity: { failed: [], sent: [] },
    ...homePlanOf(me),
    checkInDue: 0,
    checkIns: [],
    dailyCap: dashboard.today.dailyCap ?? 0,
    endingGrant: null,
    inProgress: { items: [], total: dashboard.today.inProgress },
    newMatches: { items: [], total: 0 },
    nextSendAt: null,
    now: Date.parse(dashboard.now),
    pauseReason: pauseReasonOf(
      dashboard.sending.running,
      dashboard.sending.pauseReason,
    ),
    queue: { position: null, sendAt: null },
    queued: 0,
    ready: { approved: 0, companies: [], ready: dashboard.today.ready },
    ranges: {
      "7D": homeRangeOf(dashboard.ranges["7D"]),
      "30D": homeRangeOf(dashboard.ranges["30D"]),
      "90D": homeRangeOf(dashboard.ranges["90D"]),
    },
    recentInbox: [],
    remainingToday: dashboard.today.remaining ?? 0,
    reviews: { applications: 0, list: [], total: dashboard.today.needsYou },
    running: dashboard.sending.running,
    sentToday: dashboard.today.sent,
    strengthen: null,
    timeZone: dashboard.timeZone,
  });
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The Home response.
 */
export async function fetchHome(
  client: EngineClient = engineClient(),
): Promise<HomeResponse> {
  const [dashboard, me] = await Promise.all([
    client.request("GET", "/api/v1/dashboard", DashboardResponseSchema),
    // Home still loads when the account server is away; the plan then reads as unavailable.
    client.request("GET", "/api/v1/me", MeResponseSchema).catch(() => null),
  ]);

  return homeResponseOf(dashboard, me);
}

/** @returns The Home query. */
export function useHomeData() {
  return useQuery({
    queryFn: async () => fetchHome(),
    queryKey: ["home"],
    retry: 1,
  });
}

/**
 * The engine has no check-in route: a card moves only through its own state machine, so answering is refused.
 * @returns A mutation that always refuses.
 */
export function useAnswerCheckIn() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (_input: {
      answer: string;
      id: string;
    }): Promise<never> => {
      await Promise.resolve();

      throw new Error("The engine has no check-in route.");
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["home"] });
    },
  });
}

/**
 * The engine builds sending state from setup and the daily cap; it exposes no user pause or resume route. The
 * mutation refuses so the Home control reports a real failure instead of a fake pause.
 * @returns A mutation that always refuses.
 */
export function useRunning() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (_running: boolean): Promise<never> => {
      await Promise.resolve();

      throw new Error("The engine has no pause or resume route.");
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["home"] });
    },
  });
}
