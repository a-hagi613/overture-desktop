/**
 * Google sign-in for the desktop app (`docs/SPEC.md` §11.1).
 *
 * The engine owns the whole flow: it makes the PKCE pair, opens the system browser, receives the loopback
 * callback, exchanges the one-time code and keeps the device token. The UI only asks the engine to start sign-in
 * and asks it who is signed in; the token never reaches the webview.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  AuthSignInResponseSchema,
  AuthSignOutResponseSchema,
  MeResponseSchema,
} from "@overture/shared";

import { engineClient } from "./engine.ts";
import { EngineApiError } from "./engine-client.ts";

/**
 * @param options The query options.
 * @param options.refetchInterval How often to ask again while waiting, in milliseconds, or false to stop.
 * @returns Who is signed in, as the engine's proxy of the server's `/v1/me` reports it.
 */
export function useMe(options: { refetchInterval?: number | false } = {}) {
  return useQuery({
    queryKey: ["me"],
    retry: false,
    retryOnMount: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: options.refetchInterval ?? false,
    // The system browser takes focus while the user signs in, so keep polling while this window is hidden.
    refetchIntervalInBackground: true,
    queryFn: async () =>
      engineClient().request("GET", "/api/v1/me", MeResponseSchema),
  });
}

/**
 * @returns A mutation that asks the engine to open the system browser at the sign-in page.
 */
export function useStartSignIn() {
  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        "/api/v1/auth/sign-in",
        AuthSignInResponseSchema,
      ),
  });
}

/**
 * @returns A mutation that forgets the device token on this computer.
 */
export function useSignOut() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        "/api/v1/auth/sign-out",
        AuthSignOutResponseSchema,
      ),
    onSuccess: async () => {
      // The active query refetches at once against the now empty store and settles as signed out.
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    },
  });
}

/**
 * Whether a `/v1/me` failure means the account is not invited yet (the waitlist, `docs/SPEC.md` §7.0).
 * @param error The error from the `/v1/me` query, or null.
 * @returns True for a 403 from the server.
 */
export function isWaitlisted(error: Error | null): boolean {
  return error instanceof EngineApiError && error.status === 403;
}

/**
 * Whether a `/v1/me` failure simply means nobody has signed in on this computer yet.
 * @param error The error from the `/v1/me` query, or null.
 * @returns True for a 401 from the engine or the server.
 */
export function isSignedOut(error: Error | null): boolean {
  return error instanceof EngineApiError && error.status === 401;
}
