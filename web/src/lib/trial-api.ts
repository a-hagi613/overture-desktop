/**
 * The trial card check (`docs/SPEC.md` §11.2).
 *
 * Overture's server set up a Stripe SetupIntent and verified the saved card. The desktop account server has no
 * trial route yet, so these calls fail with a plain reason instead of sending the person to a Stripe page that
 * would not come back to a verifier (see `docs/design/overture-adapter-gaps.md`). The outcome type is kept so the
 * copied onboarding screen compiles unchanged.
 */

/** What verifying a trial card can mean, exactly as Overture's onboarding screen handles it. */
export type TrialCardVerifyOutcome =
  "already_trialed" | "already_used" | "declined" | "granted" | "pending";

const NOT_AVAILABLE =
  "The trial card check is not available on this computer yet. Choose a plan to continue.";

/**
 * @returns Never; the desktop has no trial setup route to open.
 */
export async function startCardSetup(): Promise<string> {
  return await Promise.reject(new Error(NOT_AVAILABLE));
}

/**
 * @param sessionId The Checkout session the browser returned with; unused because no verifier exists yet.
 * @returns Never; the desktop has no trial verification route.
 */
export async function verifyTrialCard(
  sessionId: string,
): Promise<TrialCardVerifyOutcome> {
  return await Promise.reject(
    new Error(
      sessionId === ""
        ? NOT_AVAILABLE
        : `${NOT_AVAILABLE} (the returned session cannot be verified)`,
    ),
  );
}
