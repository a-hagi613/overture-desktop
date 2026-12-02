/**
 * The Home dashboard read model (`docs/SPEC.md` §9, issue #203).
 *
 * Home answers four questions in one cheap read: can cards be sent yet (the onboarding steps still missing),
 * is the engine sending (or paused, and why), what today's counts are, and how many were sent and confirmed on
 * each of the last 7, 30 and 90 local days. Every number comes from the desktop database; nothing here calls the
 * server, the relay or a model.
 *
 * Cost: one scan of `applications` feeds the counts and both series, and the remaining reads are the Settings
 * row and the saved-profile check. The day series is bucketed in the person's own time zone with
 * `calendarDayKey`, so an evening send is never filed under tomorrow.
 */

import type {
  DashboardDayPoint,
  DashboardPauseReason,
  DashboardRange,
  DashboardRangeKey,
  DashboardResponse,
  DashboardSetupStep,
} from "@overture/shared/api";
import { DashboardResponseSchema } from "@overture/shared/api";
import { applications } from "@overture/shared/db/desktop-schema";

import { calendarDayKey } from "../core/pacing.ts";
import type { Clock } from "../core/clock.ts";
import type { EngineStore } from "../core/store.ts";
import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import { readOnboardingProgress } from "./onboarding.ts";

/** How many local days each chart range covers. */
const RANGE_DAYS: Readonly<Record<DashboardRangeKey, number>> = {
  "7D": 7,
  "30D": 30,
  "90D": 90,
};

/** The states that mean the engine is working on a card right now, not waiting on the person. */
const IN_PROGRESS_STATES: ReadonlySet<string> = new Set([
  "approved",
  "queued",
  "filling",
  "verifying",
  "submitting",
]);

/** Everything the dashboard reads. */
export interface DashboardDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
  store: Pick<EngineStore, "getSearchProfiles" | "getSettings">;
}

/**
 * The local calendar days a range covers, oldest first.
 * @param now The current instant.
 * @param timeZone The person's IANA time zone.
 * @param days How many days, today included.
 * @returns `YYYY-MM-DD` keys, ending with the person's today.
 */
function dayKeysEndingAt(now: Date, timeZone: string, days: number): string[] {
  const today = calendarDayKey(now, timeZone);
  const [year, month, day] = today.split("-").map(Number);
  const end = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1);

  return Array.from({ length: days }, (_, index) => {
    const at = new Date(end - (days - 1 - index) * 86_400_000);

    return at.toISOString().slice(0, 10);
  });
}

/**
 * Counts the days one application belongs to, keyed by the local day.
 * @param byDay The map being filled.
 * @param at The stored ISO instant.
 * @param timeZone The person's IANA time zone.
 */
function countDay(
  byDay: Map<string, number>,
  at: string | null,
  timeZone: string,
): void {
  if (at === null) {
    return;
  }

  const key = calendarDayKey(new Date(at), timeZone);

  byDay.set(key, (byDay.get(key) ?? 0) + 1);
}

/**
 * Reads the Home dashboard (`§9`).
 *
 * @param dependencies The database, key facade, clock and Settings store.
 * @returns The dashboard, parsed against the shared contract before it is sent.
 */
export function dashboardOf(
  dependencies: DashboardDependencies,
): DashboardResponse {
  const settings = dependencies.store.getSettings();
  const now = dependencies.clock.now();
  const { timeZone } = settings;
  const todayKey = calendarDayKey(now, timeZone);

  const progress = readOnboardingProgress({
    ai: null,
    clock: dependencies.clock,
    database: dependencies.database,
    profiles: () => dependencies.store.getSearchProfiles(),
    vault: dependencies.vault,
  });

  const missing: DashboardSetupStep[] = [];

  if (!progress.signedIn) {
    missing.push("sign-in");
  }

  if (!progress.resumeUploaded) {
    missing.push("resume");
  }

  if (!progress.gapsDone) {
    missing.push("gaps");
  }

  if (!progress.preferencesSaved) {
    missing.push("preferences");
  }

  if (!progress.planChosen) {
    missing.push("plan");
  }

  let confirmedToday = 0;
  let inProgress = 0;
  let needsYou = 0;
  let ready = 0;
  let sentToday = 0;

  const sentByDay = new Map<string, number>();
  const confirmedByDay = new Map<string, number>();

  const rows = dependencies.database.db
    .select({
      state: applications.state,
      stateChangedAt: applications.stateChangedAt,
      submittedAt: applications.submittedAt,
    })
    .from(applications)
    .all();

  for (const row of rows) {
    if (row.state === "ready") {
      ready += 1;
    } else if (row.state === "needs_you") {
      needsYou += 1;
    } else if (IN_PROGRESS_STATES.has(row.state)) {
      inProgress += 1;
    }

    if (row.submittedAt !== null) {
      countDay(sentByDay, row.submittedAt, timeZone);

      if (calendarDayKey(new Date(row.submittedAt), timeZone) === todayKey) {
        sentToday += 1;
      }
    }

    if (row.state === "confirmed") {
      countDay(confirmedByDay, row.stateChangedAt, timeZone);

      if (calendarDayKey(new Date(row.stateChangedAt), timeZone) === todayKey) {
        confirmedToday += 1;
      }
    }
  }

  const rangeOf = (key: DashboardRangeKey): DashboardRange => {
    const days = RANGE_DAYS[key];

    const points: DashboardDayPoint[] = dayKeysEndingAt(
      now,
      timeZone,
      days,
    ).map((day) => ({
      confirmed: confirmedByDay.get(day) ?? 0,
      day,
      sent: sentByDay.get(day) ?? 0,
    }));

    return { days, points };
  };

  const ranges: DashboardResponse["ranges"] = {
    "7D": rangeOf("7D"),
    "30D": rangeOf("30D"),
    "90D": rangeOf("90D"),
  };

  const dailyCap = settings.dailyLimitEnabled ? settings.dailyLimit : null;
  const limitSpent = dailyCap !== null && sentToday >= dailyCap;
  let pauseReason: DashboardPauseReason | null = null;

  if (missing.length > 0) {
    pauseReason = "setup";
  } else if (limitSpent) {
    pauseReason = "daily_limit";
  }

  return DashboardResponseSchema.parse({
    now: now.toISOString(),
    ranges,
    sending: { pauseReason, running: pauseReason === null },
    setup: { missing, readyToSend: missing.length === 0 },
    timeZone,
    today: {
      confirmed: confirmedToday,
      dailyCap,
      inProgress,
      needsYou,
      ready,
      remaining: dailyCap === null ? null : Math.max(0, dailyCap - sentToday),
      sent: sentToday,
    },
  });
}
