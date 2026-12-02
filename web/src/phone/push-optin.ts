/**
 * The phone's Web Push opt-in (`docs/SPEC.md` §13). The notification permission, the service worker and the server
 * call come in as dependencies, so every outcome is tested without a browser. Nothing here names a company or a job:
 * the server only ever sends counts.
 */

/** The part of a push subscription the opt-in reads. */
export interface PushSubscriptionLike {
  endpoint: string;
  toJSON: () => {
    endpoint?: string | undefined;
    keys?: { p256dh?: string; auth?: string } | undefined;
  };
}

/** The part of a service worker registration the opt-in reads. */
export interface PushRegistrationLike {
  pushManager: {
    subscribe: (options: {
      userVisibleOnly: true;
      applicationServerKey: Uint8Array<ArrayBuffer>;
    }) => Promise<PushSubscriptionLike>;
  };
}

/** Everything the opt-in needs from the browser and the server. */
export interface PushOptInDeps {
  /** Whether the browser has Service Workers, the Push API and Notifications at all. */
  supported: boolean;
  /** True on iOS-style browsers that allow push only for an app added to the Home Screen. */
  needsHomeScreen: boolean;
  requestPermission: () => Promise<NotificationPermission>;
  registration: () => Promise<PushRegistrationLike>;
  /** The server's VAPID public key, or null when the server has none configured. */
  fetchPublicKey: () => Promise<string | null>;
  /** Saves the subscription on the server, returning whether the server accepted it. */
  saveSubscription: (body: {
    endpoint: string;
    p256dh: string;
    auth: string;
  }) => Promise<boolean>;
}

/** How the opt-in ended. */
export type PushOptInOutcome =
  | { kind: "on" }
  | { kind: "denied" }
  | { kind: "unsupported" }
  | { kind: "needs_home_screen" }
  | { kind: "error" };

/**
 * Decodes a base64url string into the bytes the Push API wants as the application server key.
 * @param value The base64url text.
 * @returns The decoded bytes.
 */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");

  const binary = atob(padded);

  return Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0);
}

/**
 * Asks for notification permission, subscribes the phone and saves the subscription on the server.
 * @param deps The browser, the server and the permission prompt.
 * @returns How the opt-in ended. Anything but `on` leaves the phone unsubscribed.
 */
export async function enablePush(
  deps: PushOptInDeps,
): Promise<PushOptInOutcome> {
  if (!deps.supported) {
    return { kind: "unsupported" };
  }

  if (deps.needsHomeScreen) {
    return { kind: "needs_home_screen" };
  }

  try {
    const permission = await deps.requestPermission();

    if (permission !== "granted") {
      return { kind: "denied" };
    }

    const publicKey = await deps.fetchPublicKey();

    if (publicKey === null) {
      return { kind: "error" };
    }

    const registration = await deps.registration();

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(publicKey),
    });

    const json = subscription.toJSON();

    const p256dh = json.keys?.p256dh;
    const auth = json.keys?.auth;

    if (
      json.endpoint === undefined ||
      p256dh === undefined ||
      auth === undefined
    ) {
      return { kind: "error" };
    }

    const saved = await deps.saveSubscription({
      endpoint: json.endpoint,
      p256dh,
      auth,
    });

    return saved ? { kind: "on" } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}
