/**
 * The sign-in surface the copied components call, backed by the desktop engine's sign-in flow.
 *
 * There is no better-auth client in the webview on the desktop: the engine makes the PKCE pair, opens the system
 * browser, receives the callback and keeps the device token (`docs/SPEC.md` §11.1). This module keeps the names
 * the copied screens import (`authClient.useSession`, `getSession`, `signOut`, `signIn.social`, and so on) and
 * maps them onto the engine, refusing the flows the desktop does not offer instead of pretending.
 */

import {
  AuthSignInResponseSchema,
  AuthSignOutResponseSchema,
  MeResponseSchema,
} from "@overture/shared";
import type { MeResponse } from "@overture/shared";

import { useMe } from "./desktop-sign-in.ts";
import { engineClient } from "./engine.ts";
import { EngineApiError } from "./engine-client.ts";
import type { EngineClient } from "./engine-client.ts";
import { queryClient as desktopQueryClient } from "./query-client.ts";

// desktop: better-auth never runs in the webview; the engine's Google sign-in page is the only provider.
const SOCIAL_PROVIDERS = new Set(["google"]);

/** The error shape better-auth returned, kept so the copied screens can read status and code. */
export interface AuthError {
  code: string;
  message: string;
  status: number;
}

/** What the shell reads from a session. */
export interface AuthSession {
  user: { email: string; name: string };
}

/** The result shape of a better-auth call. */
export interface AuthResult<Data> {
  data: Data | null;
  error: AuthError | null;
}

/** What better-auth's social call passes; the desktop only reads the provider. */
export interface SocialSignInInput {
  provider: string;
  callbackURL?: string;
  errorCallbackURL?: string;
  fetchOptions?: { headers?: Record<string, string> };
}

/** What better-auth's magic-link call passes; the desktop refuses before using the email. */
export interface MagicLinkSignInInput {
  email: string;
  callbackURL?: string;
  fetchOptions?: { headers?: Record<string, string> };
}

/**
 * @param error The thrown failure.
 * @param code The stable code the screen switches on.
 * @returns The error in better-auth's shape.
 */
function authError(error: Error, code: string): AuthError {
  return {
    code,
    message: error.message,
    status: error instanceof EngineApiError ? error.status : 0,
  };
}

/**
 * @param response The engine's parsed `/api/v1/me` answer.
 * @returns The session the copied components read.
 */
function sessionFromMe(response: MeResponse): AuthSession {
  return {
    user: { email: response.user.email, name: response.user.name ?? "" },
  };
}

// desktop: the engine holds the device token and proxies /api/v1/me, so the session is read from the engine.
/**
 * Reads the engine's session once.
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The session, or null when nobody is signed in on this computer.
 */
async function loadSession(
  client: EngineClient = engineClient(),
): Promise<AuthSession | null> {
  try {
    const response = await client.request(
      "GET",
      "/api/v1/me",
      MeResponseSchema,
    );

    return sessionFromMe(response);
  } catch (error) {
    if (error instanceof EngineApiError && error.status === 401) {
      return null;
    }

    throw error;
  }
}

/**
 * @returns The session state the copied shell and onboarding screens read.
 */
export function useSession() {
  const me = useMe();

  return {
    data: me.data === undefined ? null : sessionFromMe(me.data),
    error: me.error,
    isPending: me.isPending,
  };
}

/**
 * Opens the desktop sign-in page in the system browser.
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The error in better-auth's shape, or null when the engine started the flow.
 */
async function startSignIn(
  client: EngineClient = engineClient(),
): Promise<{ error: AuthError | null }> {
  try {
    await client.request(
      "POST",
      "/api/v1/auth/sign-in",
      AuthSignInResponseSchema,
    );

    return { error: null };
  } catch (error) {
    return {
      error: authError(
        error instanceof Error
          ? error
          : new Error("The sign-in request did not go through."),
        "sign_in_unavailable",
      ),
    };
  }
}

/**
 * The better-auth-shaped client the copied components import.
 */
export const authClient = {
  /**
   * @param client The engine client; tests inject one, the app uses the shared loopback client.
   * @returns The current session, or null when nobody is signed in.
   */
  getSession: async (
    client: EngineClient = engineClient(),
  ): Promise<AuthResult<AuthSession>> => {
    try {
      return { data: await loadSession(client), error: null };
    } catch (error) {
      return {
        data: null,
        error: authError(
          error instanceof Error
            ? error
            : new Error("The session request did not go through."),
          "session_unavailable",
        ),
      };
    }
  },

  /**
   * Revoking other sessions needs a server-side session list the desktop does not keep.
   * @returns A refusal, so the card shows its error instead of claiming the other computers were signed out.
   */
  revokeOtherSessions: async (): Promise<{ error: AuthError | null }> =>
    await Promise.resolve({
      error: {
        code: "sessions_unavailable",
        message:
          "Signing out other computers is not available on this computer yet.",
        status: 501,
      },
    }),

  signIn: {
    // desktop: every provider goes through the engine's browser flow; only Google is offered.
    /**
     * Starts the desktop sign-in flow for a provider the desktop offers.
     * @param input The provider and callback details better-auth passed.
     * @param client The engine client; tests inject one, the app uses the shared loopback client.
     * @returns Null error when the engine opened the browser, or a refusal for another provider.
     */
    social: async (
      input: SocialSignInInput,
      client: EngineClient = engineClient(),
    ): Promise<{ error: AuthError | null }> => {
      if (!SOCIAL_PROVIDERS.has(input.provider)) {
        return {
          error: {
            code: "provider_unavailable",
            message: "The desktop signs in with Google only.",
            status: 400,
          },
        };
      }

      return await startSignIn(client);
    },

    /**
     * The desktop has no email magic-link flow; it always signs in through the system browser.
     * @param input The email and callback details better-auth passed.
     * @returns A refusal, so the screen explains itself instead of claiming a mail was sent.
     */
    magicLink: async (
      input: MagicLinkSignInInput,
    ): Promise<{ error: AuthError | null }> =>
      await Promise.resolve({
        error: {
          code: "magic_link_unavailable",
          message:
            input.email.trim() === ""
              ? "Enter an email, or continue with Google."
              : "Email sign-in links are not available on this computer; continue with Google.",
          status: 400,
        },
      }),
  },

  /**
   * Forgets the device token on this computer.
   * @param client The engine client; tests inject one, the app uses the shared loopback client.
   * @returns Null error when the engine signed out.
   */
  signOut: async (
    client: EngineClient = engineClient(),
  ): Promise<{ error: AuthError | null }> => {
    try {
      await client.request(
        "POST",
        "/api/v1/auth/sign-out",
        AuthSignOutResponseSchema,
      );
      await desktopQueryClient.invalidateQueries({ queryKey: ["me"] });

      return { error: null };
    } catch (error) {
      return {
        error: authError(
          error instanceof Error
            ? error
            : new Error("The sign-out request did not go through."),
          "sign_out_failed",
        ),
      };
    }
  },

  useSession,
};
