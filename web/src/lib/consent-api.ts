/**
 * The onboarding consent record.
 *
 * Overture's account server stored which terms version a person accepted. The desktop account server and the
 * engine have no consent record or version list yet, so this adapter reports an empty state and refuses to
 * pretend an acceptance was stored (see `docs/design/overture-adapter-gaps.md`). Reporting an empty current
 * version is deliberate: the onboarding screen must not auto-accept terms that were never shown or recorded.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/** One published consent version. */
export interface ConsentVersion {
  publishedAt: string;
  text: string;
  version: string;
}

/** The consent state Overture's onboarding reads. */
export interface ConsentState {
  accepted: { at: string; version: string } | null;
  current: ConsentVersion;
}

/** The empty state: nothing published and nothing accepted on this computer. */
export const EMPTY_CONSENT: ConsentState = {
  accepted: null,
  current: { publishedAt: "", text: "", version: "" },
};

/**
 * @returns The empty consent state; no acceptance is invented.
 */
export async function fetchConsent(): Promise<ConsentState> {
  return await Promise.resolve(EMPTY_CONSENT);
}

/**
 * @returns An empty version list; the account server publishes none for the desktop yet.
 */
export async function fetchConsentVersions(): Promise<ConsentVersion[]> {
  return await Promise.resolve([]);
}

/**
 * @param version The version the screen would accept.
 * @returns Never; there is nowhere to store an acceptance.
 */
export async function acceptConsent(version: string): Promise<ConsentState> {
  return await Promise.reject(
    new Error(
      `Accepting terms version ${JSON.stringify(version)} is not available on this computer yet.`,
    ),
  );
}

export const consentKey = ["consent"] as const;
export const consentVersionsKey = ["consent-versions"] as const;

/**
 * @returns The consent state, always the empty one on the desktop.
 */
export function useConsent() {
  return useQuery({ queryFn: fetchConsent, queryKey: consentKey });
}

/**
 * @param enabled Whether the screen needs the published versions.
 * @returns The version list, always empty on the desktop.
 */
export function useConsentVersions(enabled: boolean) {
  return useQuery({
    enabled,
    queryFn: fetchConsentVersions,
    queryKey: consentVersionsKey,
  });
}

/**
 * @returns A mutation that fails loudly instead of recording an acceptance.
 */
export function useAcceptConsent() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: acceptConsent,
    onSuccess: (state: ConsentState) => {
      client.setQueryData(consentKey, state);
      void client.invalidateQueries({ queryKey: consentVersionsKey });
    },
  });
}
