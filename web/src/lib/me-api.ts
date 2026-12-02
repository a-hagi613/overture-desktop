/**
 * The signed-in session the copied Overture screens read, backed by the engine's `/api/v1/me` proxy.
 *
 * The desktop has no better-auth session of its own: the engine keeps the device token and asks the account
 * server who is signed in (`docs/SPEC.md` §11.1). This module keeps the names and shapes the copied components
 * import, and fills what the account server does not report with honest empty values (see
 * `docs/design/overture-adapter-gaps.md`).
 */

import { useQuery } from "@tanstack/react-query";

import { MeResponseSchema } from "@overture/shared/server-api";

import { isDesktopFeatureEnabled } from "./desktop-features.ts";
import type { MeResponse } from "@overture/shared/server-api";
import type { PlanKind, PlanLimits } from "@overture/shared/plans";

import { engineClient } from "./engine.ts";
import type { EngineClient } from "./engine-client.ts";

function parseHttpUrl(raw: string) {
  try {
    const parsed = new URL(raw);

    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/** The user fields Overture's components read. */
export interface MeUser {
  email: string;
  /** The desktop account server does not report verification to the engine yet, so this stays false. */
  emailVerified: boolean;
  id: string;
  name: string;
  /** The desktop account server does not report a role, so the admin portal stays hidden. */
  role: string;
}

/**
 * The session payload `GET /api/me` had in Overture, plus the plan fields the desktop engine knows.
 *
 * `plan`, `limits`, `usedToday`, `usedPeriod` and `aiBudgetLeftMicros` are the account server's real counters.
 */
export interface Me {
  adminOrigin: string | null;
  adminOwnerEmail: string | null;
  socialProviders: string[];
  turnstileScriptUrl?: string;
  turnstileSiteKey?: string;
  user: MeUser | null;
  plan: PlanKind;
  limits: PlanLimits;
  usedToday: number;
  usedPeriod: number;
  aiBudgetLeftMicros: number;
}

/**
 * A key of its own: `desktop-sign-in.ts` already caches the raw `/api/v1/me` answer under `["me"]`, and this
 * module shapes that answer differently, so sharing the key would hand one shape to the other's screens.
 */
export const ME_QUERY_KEY = ["me", "account"] as const;

const ME_STALE_TIME_MS = 5 * 60 * 1000;

/**
 * Shapes the engine's `/api/v1/me` answer the way the copied screens expect it.
 * @param response The engine's parsed answer.
 * @returns The session payload, with an empty role, no admin origin and the account server's plan fields.
 */
export function meFromEngine(response: MeResponse): Me {
  return {
    adminOrigin: null,
    adminOwnerEmail: null,
    socialProviders: [],
    user: {
      email: response.user.email,
      emailVerified: false,
      id: response.user.id,
      name: response.user.name ?? "",
      role: "",
    },
    plan: response.plan,
    limits: response.limits,
    usedToday: response.usedToday,
    usedPeriod: response.usedPeriod,
    aiBudgetLeftMicros: response.aiBudgetLeftMicros,
  };
}

/**
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns Who is signed in on this computer, as the engine's proxy of the account server reports it.
 */
export async function fetchMe(client: EngineClient = engineClient()) {
  const response = await client.request("GET", "/api/v1/me", MeResponseSchema);

  return meFromEngine(response);
}

/**
 * Full query state for the session, including pending status before the engine answers.
 * @returns The React Query result for `/api/v1/me`.
 */
export function useMeQuery() {
  return useQuery({
    queryFn: async () => await fetchMe(),
    queryKey: ME_QUERY_KEY,
    retry: false,
    staleTime: ME_STALE_TIME_MS,
  });
}

/**
 * The signed-in session as the engine reports it.
 * @returns The session payload, or undefined while it is loading or unreadable.
 */
export function useMe() {
  return useMeQuery().data;
}

/**
 * The Admin Portal entry for an owner, and null for everyone else.
 * @param me The session payload from `useMe`.
 * @returns The admin host origin with the portal path, or null.
 */
export function adminPortalHref(me: Me | undefined) {
  // desktop: the Admin Portal is a server surface the desktop build switches off (`DESKTOP_FEATURES.admin`).
  if (!isDesktopFeatureEnabled("admin")) {
    return null;
  }

  if (me?.user?.role !== "owner") {
    return null;
  }

  if (me.adminOrigin === null) {
    return null;
  }

  const parsed = parseHttpUrl(me.adminOrigin);

  return parsed === null ? null : `${parsed.origin}/admin`;
}

/**
 * Whether a URL points at a different origin than the page rendering it.
 * @param href The absolute URL to compare.
 * @param pageOrigin The origin of the page that would link to it.
 * @returns True when the two do not share an origin.
 */
export function isCrossOrigin(href: string, pageOrigin: string) {
  const parsed = parseHttpUrl(href);

  return parsed !== null && parsed.origin !== pageOrigin;
}

/**
 * The admin handoff target: the admin host with the page's own path, query and hash.
 * @param adminOrigin The admin host from `GET /api/me`.
 * @param pathname The current pathname.
 * @param search The current query string, including its leading `?`.
 * @param hash Optional hash fragment, including its leading `#`.
 * @returns The absolute URL the handoff card links to.
 */
export function handoffHref(
  adminOrigin: string,
  pathname: string,
  search: string,
  hash = "",
) {
  const parsed = parseHttpUrl(adminOrigin);

  return parsed === null
    ? `${pathname}${search}${hash}`
    : `${parsed.origin}${pathname}${search}${hash}`;
}

/**
 * The admin host a cross-origin handoff would open.
 * @param adminOrigin The admin host from `GET /api/me`.
 * @returns The hostname shown to the owner.
 */
export function adminHostOf(adminOrigin: string) {
  const parsed = parseHttpUrl(adminOrigin);

  return parsed === null ? adminOrigin : parsed.host;
}
