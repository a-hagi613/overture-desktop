/**
 * Connects the Web Push opt-in to the browser and the server (`docs/SPEC.md` §13). This is the only place the phone
 * touches the Push API; the logic itself lives in `push-optin.ts` and is tested there.
 */

import { PushConfigResponseSchema } from "@overture/shared/server-api";

import { enablePush } from "./push-optin.ts";
import type { PushOptInOutcome, PushRegistrationLike } from "./push-optin.ts";

/**
 * Whether the phone is running as an installed app, which iOS needs before it allows push.
 * @returns True when the app was added to the Home Screen or is shown standalone.
 */
function isInstalledApp(): boolean {
  const iosStandalone =
    "standalone" in navigator ? navigator.standalone : false;

  return (
    globalThis.matchMedia("(display-mode: standalone)").matches ||
    iosStandalone === true
  );
}

/**
 * Reads the server's VAPID public key.
 * @returns The key, or null when the server has none or the answer is unreadable.
 */
async function fetchPublicKey(): Promise<string | null> {
  const response = await fetch("/v1/push/config", {
    credentials: "same-origin",
  });

  if (!response.ok) {
    return null;
  }

  const parsed = PushConfigResponseSchema.safeParse(await response.json());

  return parsed.success ? parsed.data.publicKey : null;
}

/**
 * Turns notifications on for this phone.
 * @returns How the opt-in ended.
 */
export async function enablePushFromPhone(): Promise<PushOptInOutcome> {
  const iosLike = /iPhone|iPad|iPod/u.test(navigator.userAgent);

  return enablePush({
    supported:
      "serviceWorker" in navigator &&
      "PushManager" in globalThis &&
      "Notification" in globalThis,
    needsHomeScreen: iosLike && !isInstalledApp(),
    requestPermission: async () => Notification.requestPermission(),
    registration: async () => {
      await navigator.serviceWorker.register("/app/sw.js", {
        scope: "/app/",
        type: "module",
      });

      const registration: PushRegistrationLike =
        await navigator.serviceWorker.ready;

      return registration;
    },
    fetchPublicKey,
    saveSubscription: async (body) => {
      const response = await fetch("/v1/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });

      return response.ok;
    },
  });
}
