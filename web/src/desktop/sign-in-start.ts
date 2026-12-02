import { authClient } from "../lib/auth-client.ts";
import { engineClient } from "../lib/engine.ts";
import type { EngineClient } from "../lib/engine-client.ts";

/**
 * Starts the desktop sign-in through the copied screens' `authClient` adapter, which asks the engine to open the
 * system browser (`docs/SPEC.md` §11.1). The webview never sees a token or a better-auth session.
 * @param client The engine client to call.
 * @returns The adapter's result: the engine opened the browser, or the refusal.
 */
export async function startDesktopSignIn(
  client: EngineClient = engineClient(),
): Promise<{
  error: { message: string; code: string; status: number } | null;
}> {
  return await authClient.signIn.social({ provider: "google" }, client);
}
