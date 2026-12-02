/**
 * From a stored job to a card (`docs/SPEC.md` §6, §7.3, §8).
 *
 * Search stores jobs; preparation needs an application, and the state machine starts at `discovered`. This module is
 * the one step between them: it offers the newest job of a family prep can already fill that has no application, and
 * claims it by inserting the `discovered` row under the `applications.job_id` unique index. A job therefore gets at
 * most one application, forever, even when two scheduler ticks meet on it (§2.3).
 *
 * A family whose milestone has not shipped keeps its jobs at `discovered` and unshown (§7.3), so only the families
 * listed here are ever turned into a card.
 */

import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { applications, jobs } from "@overture/shared/db/desktop-schema";

import type { EngineDatabase } from "../db/open.ts";

/** The ATS families preparation can read today: Greenhouse first, then bundle B (`§7.3`, §8 step 2). */
export const PREP_FAMILIES = [
  "greenhouse",
  "bamboohr",
  "breezy",
  "jazzhr",
  "pinpoint",
  "rippling",
  "gem",
  "jobvite",
] as const;

/** One job waiting for its application. */
export interface DiscoveredJob {
  id: string;
  ats: string;
  tenant: string;
  postingId: string;
  applyUrl: string;
  title: string;
  place: string | null;
  firstSeenAt: string;
}

/**
 * The queue of jobs that still need a card.
 */
export interface DiscoveryQueue {
  /** The newest unfilled job of a prep family, or null when every job already has an application. */
  next: () => DiscoveredJob | null;
  /** Inserts the job's `discovered` application; null when another claim reached it first. */
  claim: (jobId: string, at: string) => string | null;
}

/**
 * Builds the discovery queue over the migrated database.
 * @param options The database, the id generator used for a new application, and the families prep can read.
 * @returns The queue preparation drains.
 */
export function createDiscoveryQueue(options: {
  database: EngineDatabase;
  newId?: () => string;
  /** The families the reader can read; defaults to every family that ships a prep read. */
  families?: readonly string[];
}): DiscoveryQueue {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const families = options.families ?? PREP_FAMILIES;

  function next(): DiscoveredJob | null {
    const row = options.database.db
      .select({
        applyUrl: jobs.applyUrl,
        ats: jobs.ats,
        firstSeenAt: jobs.firstSeenAt,
        id: jobs.id,
        place: jobs.place,
        postingId: jobs.postingId,
        tenant: jobs.tenant,
        title: jobs.title,
      })
      .from(jobs)
      .leftJoin(applications, eq(applications.jobId, jobs.id))
      .where(
        and(
          inArray(jobs.ats, [...families]),
          isNull(jobs.closedAt),
          isNull(applications.id),
        ),
      )
      .orderBy(desc(jobs.firstSeenAt))
      .limit(1)
      .get();

    return row ?? null;
  }

  function claim(jobId: string, at: string): string | null {
    const id = newId();

    options.database.db
      .insert(applications)
      .values({
        attempt: 0,
        id,
        jobId,
        state: "discovered",
        stateChangedAt: at,
      })
      .onConflictDoNothing()
      .run();

    const row = options.database.db
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.jobId, jobId))
      .get();

    // A row that already existed belongs to an earlier claim; the caller prepares only its own new application.
    return row?.id === id ? id : null;
  }

  return { claim, next };
}
