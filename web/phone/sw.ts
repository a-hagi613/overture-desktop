/*
 * The phone app's service worker (`docs/SPEC.md` §13), built by Vite to `/app/sw.js`. It caches only the app shell and
 * its hashed bundles, so the app opens offline. It never caches relay answers or any `/v1/` response, and it shows push
 * notifications that carry counts only.
 *
 * It is registered as a **module** worker (`{ type: "module" }`), which every current browser engine supports
 * (Chrome/Edge 91+, Safari 15+, Firefox 147+), so it may use static imports like the rest of the app.
 */

import { z } from "zod";

/** The part of an extendable event this worker reads. The page's DOM typings do not include the worker scope. */
interface WorkerEvent {
  request: Request;
  data: { text: () => Promise<string> } | null;
  notification: { close: () => void };
  waitUntil: (work: Promise<void>) => void;
  respondWith: (response: Promise<Response>) => void;
}

/** The part of the worker global this file uses. */
interface WorkerScope {
  location: { origin: string };
  registration: {
    showNotification: (
      title: string,
      options: NotificationOptions,
    ) => Promise<void>;
  };
  clients: {
    claim: () => Promise<void>;
    openWindow: (url: string) => Promise<void>;
  };
  skipWaiting: () => Promise<void>;
  addEventListener: (
    type: string,
    listener: (event: WorkerEvent) => void,
  ) => void;
}

// The worker global, typed as this file uses it. Module scope shadows the page's `self`, so no assertion is needed.
declare const self: WorkerScope;

const scope = self;

const SHELL_CACHE = "overture-phone-shell-v1";
const SHELL_PATH = "/app/";

const PUSH_FALLBACK = {
  title: "Overture",
  body: "Open Overture to see your numbers.",
};

/** A push payload is a title and a body, and nothing else is shown. */
const PushMessageSchema = z.object({ title: z.string(), body: z.string() });

/**
 * The build files the shell names: its hashed script, its stylesheet, the module preload and the icons. Fonts are
 * named from inside the stylesheet and are cached on their first controlled request.
 * @param html The shell document.
 * @returns Absolute same-origin paths under `/app/`, without the shell itself.
 */
function shellAssetsFrom(html: string): string[] {
  const paths = new Set<string>();

  const references = html.matchAll(/(?:src|href)="(?<path>\/app\/[^"]+)"/gu);

  for (const reference of references) {
    const path = reference.groups?.["path"];

    if (path !== undefined && path !== SHELL_PATH) {
      paths.add(path);
    }
  }

  return [...paths];
}

/**
 * Stores the app shell and the files it loads, so the very first offline open is the app rather than a blank page.
 * Caching only the shell is not enough: its script and stylesheet were requested before the worker controlled the
 * page on the first visit.
 */
async function installShell(): Promise<void> {
  const cache = await caches.open(SHELL_CACHE);
  const response = await fetch(SHELL_PATH);

  if (!response.ok) {
    throw new Error(`the phone shell answered ${String(response.status)}`);
  }

  const html = await response.clone().text();

  await cache.put(SHELL_PATH, response.clone());
  await cache.addAll(shellAssetsFrom(html));
  await scope.skipWaiting();
}

/**
 * Answers a page navigation from the network, keeping the shell fresh, or from the cached shell when offline.
 * @param request The navigation request.
 * @returns The response for the page.
 */
async function answerNavigation(request: Request): Promise<Response> {
  try {
    const response = await fetch(request);

    if (response.ok) {
      const cache = await caches.open(SHELL_CACHE);

      await cache.put(SHELL_PATH, response.clone());
    }

    return response;
  } catch {
    const shell = await caches.match(SHELL_PATH);

    return shell ?? Response.error();
  }
}

/**
 * Answers a hashed bundle from the cache, fetching and keeping it on the first request.
 * @param request The asset request.
 * @returns The response for the asset.
 */
async function answerAsset(request: Request): Promise<Response> {
  const hit = await caches.match(request);

  if (hit !== undefined) {
    return hit;
  }

  const response = await fetch(request);

  if (response.ok) {
    const cache = await caches.open(SHELL_CACHE);

    await cache.put(request, response.clone());
  }

  return response;
}

/**
 * Reads the notification words from a push. Anything that is not the two words falls back to the generic ones.
 * @param event The push event.
 * @returns The title and body to show.
 */
async function messageFrom(
  event: WorkerEvent,
): Promise<{ title: string; body: string }> {
  if (event.data === null) {
    return PUSH_FALLBACK;
  }

  try {
    const raw: unknown = JSON.parse(await event.data.text());
    const parsed = PushMessageSchema.safeParse(raw);

    return parsed.success ? parsed.data : PUSH_FALLBACK;
  } catch {
    return PUSH_FALLBACK;
  }
}

/**
 * Shows one counts-only notification for a push.
 * @param event The push event.
 */
async function showCountsNotification(event: WorkerEvent): Promise<void> {
  const message = await messageFrom(event);

  await scope.registration.showNotification(message.title, {
    body: message.body,
    icon: "/app/icons/icon-192.png",
    tag: "overture-counts",
  });
}

scope.addEventListener("install", (event) => {
  event.waitUntil(installShell());
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(scope.clients.claim());
});

scope.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (
    request.method !== "GET" ||
    url.origin !== scope.location.origin ||
    !url.pathname.startsWith("/app/")
  ) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(answerNavigation(request));

    return;
  }

  if (url.pathname.startsWith("/app/assets/")) {
    event.respondWith(answerAsset(request));
  }
});

scope.addEventListener("push", (event) => {
  event.waitUntil(showCountsNotification(event));
});

scope.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(scope.clients.openWindow(SHELL_PATH));
});
