/**
 * One live posting the fill-only rehearsal opens (`docs/SPEC.md` §7.2, §21 M3).
 *
 * The coordinates are the same `(ats, tenant, posting_id)` a stored job has, so the rehearsal reads the form
 * through exactly the reader prep uses.
 */

import type { Ats } from "@overture/shared/ats";

export interface AtsPosting {
  ats: Ats;
  /** The board token or the employer's board host. */
  tenant: string;
  postingId: string;
  /** The live posting URL a person copied from the board. */
  url: string;
  /** ISO-3166-1 alpha-2 code, for country-scoped facts. */
  country?: string | null;
}
