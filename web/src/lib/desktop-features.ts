/**
 * Which Overture surfaces the desktop build ships (issue #182). The desktop app runs its own engine and has no
 * Cloudflare Worker, so the screens that only Overture's server could power are switched off in this one map, and
 * their adapters answer with a typed `unavailable` result instead of inventing data (`docs/SPEC.md` §2). The route
 * table and the nav read this map; no feature file keeps a flag of its own.
 *
 * Each unavailable adapter is a real `async` function that yields once and then rejects (the repo's lint rules
 * require both), so a screen sees an ordinary query error and its own load-failed card, never a fake empty answer.
 */

/** One Overture surface the desktop build can switch on or off. */
export type DesktopFeature =
  | "inbox"
  | "calendar"
  | "calendar-feed"
  | "notifications"
  | "admin"
  | "code-wait"
  | "turnstile";

/** The on/off state of every surface, keyed by the surface's name. */
export interface DesktopFeatureState {
  readonly inbox: boolean;
  readonly calendar: boolean;
  readonly "calendar-feed": boolean;
  readonly notifications: boolean;
  readonly admin: boolean;
  readonly "code-wait": boolean;
  readonly turnstile: boolean;
}

/** Every surface switched off: the desktop build does not ship the Overture-only screens yet. */
export const DESKTOP_FEATURES: DesktopFeatureState = {
  admin: false,
  calendar: false,
  "calendar-feed": false,
  inbox: false,
  notifications: false,
  "code-wait": false,
  turnstile: false,
};

/** Every surface name, in the order the shell and the route table list them. */
export const DESKTOP_FEATURE_NAMES = [
  "inbox",
  "calendar",
  "calendar-feed",
  "notifications",
  "admin",
  "code-wait",
  "turnstile",
] as const satisfies readonly DesktopFeature[];

/** What an adapter answers for a surface the desktop build has switched off: no payload to mistake for data. */
export interface UnavailableResult {
  readonly reason: "surface_disabled";
  readonly status: "unavailable";
  readonly surface: DesktopFeature;
}

/**
 * Whether the desktop build ships a surface.
 * @param feature The surface to check.
 * @returns `true` only when `DESKTOP_FEATURES` switches it on.
 */
export function isDesktopFeatureEnabled(feature: DesktopFeature): boolean {
  return DESKTOP_FEATURES[feature];
}

/**
 * The typed `unavailable` result for a surface the desktop build has switched off.
 * @param surface The surface whose adapter answered.
 * @returns The result, carrying the surface and no data.
 */
export function unavailableSurface(surface: DesktopFeature): UnavailableResult {
  return { reason: "surface_disabled", status: "unavailable", surface };
}

/**
 * The error an unavailable adapter rejects with, so a screen or a `catch` can tell a switched-off surface from a
 * request that failed. It is the `UnavailableResult` plus the `Error` contract React Query expects.
 */
export class SurfaceUnavailableError
  extends Error
  implements UnavailableResult
{
  readonly reason = "surface_disabled" as const;
  readonly status = "unavailable" as const;
  readonly surface: DesktopFeature;

  constructor(surface: DesktopFeature) {
    super(`The ${surface} screen is not available in the desktop app.`);
    this.name = "SurfaceUnavailableError";
    this.surface = surface;
  }
}
