/**
 * The support-access audit list on the account page.
 *
 * The desktop account server keeps no support-access audit trail yet, so this adapter returns an empty list —
 * "no one has used support access" — rather than inventing entries (see
 * `docs/design/overture-adapter-gaps.md`).
 */

import { useQuery } from "@tanstack/react-query";

/** One support-access record's detail values; the audit trail stores plain JSON scalars. */
export type SupportAccessDetailValue = string | number | boolean | null;

/** One support-access record as Overture's card prints it. */
export interface SupportAccessEntry {
  action: string;
  at: number;
  detail: Record<string, SupportAccessDetailValue>;
  id: string;
  reason: string;
}

export const SUPPORT_ACCESS_QUERY_KEY = ["support-access"] as const;

/**
 * @returns An empty audit list; the desktop server records no support access.
 */
export async function fetchSupportAccess(): Promise<SupportAccessEntry[]> {
  return await Promise.resolve([]);
}

/**
 * @returns The query whose data is the (currently empty) audit list.
 */
export function useSupportAccess() {
  return useQuery({
    queryKey: SUPPORT_ACCESS_QUERY_KEY,
    queryFn: fetchSupportAccess,
  });
}
