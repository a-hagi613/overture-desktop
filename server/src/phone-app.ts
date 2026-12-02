/**
 * Serves the built phone app under `/app` (`docs/SPEC.md` §4.3, §15). The build is a Workers static-assets binding:
 * the Worker answers `/app` itself so it can set the phone's own content policy, and every other path (`/sign-in`,
 * `/account`, `/download`, `/desktop/sign-in`) is left untouched.
 *
 * The app is a single-page app: any path under `/app` that is not a file gets the app shell, and the shell reads the
 * route. A missing file with an extension is a real 404, so a broken asset is never mistaken for a page.
 */

import { htmlPage } from "./pages.ts";

/** The one address prefix the phone app owns. */
export const PHONE_APP_PREFIX = "/app";

/**
 * The phone app's content policy. Scripts, workers and the manifest come only from this origin; nothing is inline,
 * nothing is evaluated, and no other origin can frame the app. Styles may be inline because React and Motion set
 * some styles as attributes; fonts may be data URLs because Vite inlines the small subsets the build uses.
 */
export const PHONE_APP_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** The part of the binding this module uses. The real `ASSETS` binding satisfies it. */
export interface AssetsFetcher {
  fetch: (request: Request) => Promise<Response>;
}

/**
 * The app shell's build path. The build keeps the `/app/` prefix (`server/phone-dist/app`), so no asset can sit at `/`
 * and shadow the website.
 */
const PHONE_SHELL = `${PHONE_APP_PREFIX}/`;

/**
 * Maps a request path under `/app` to its build path, or null when the path is not the phone app's.
 * @param pathname The request path, as the URL parser gave it.
 * @returns The build path, such as `/app/assets/index-abc.js` or `/app/` for the shell, or null.
 */
export function phoneAssetPath(pathname: string): string | null {
  if (pathname === PHONE_APP_PREFIX || pathname === PHONE_SHELL) {
    return PHONE_SHELL;
  }

  if (!pathname.startsWith(PHONE_SHELL)) {
    return null;
  }

  const rest = pathname.slice(PHONE_APP_PREFIX.length);
  let decoded: string;

  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }

  // An encoded `..` or a backslash could name a file outside the build, so neither is ever a build path.
  if (decoded.includes("..") || decoded.includes("\\")) {
    return null;
  }

  return pathname;
}

/**
 * Whether a build path names a file (it has an extension) rather than a client-side route.
 * @param path The build path.
 * @returns True for `/assets/index.js` and false for `/applications/app_1`.
 */
function namesAFile(path: string): boolean {
  return /\.[A-Za-z0-9]+$/u.test(path);
}

/**
 * The cache policy for one build path: hashed bundles are immutable; the shell, the service worker and the manifest
 * are always revalidated so a new release reaches the phone at once.
 * @param path The build path.
 * @returns The `Cache-Control` value.
 */
function cacheControlFor(path: string): string {
  if (path.startsWith(`${PHONE_SHELL}assets/`)) {
    return "public, max-age=31536000, immutable";
  }

  return "no-cache";
}

/**
 * The response for a phone app request that the build cannot answer.
 * @param status The status code.
 * @param title The page heading.
 * @param message The explanation.
 * @returns The HTML response with the phone policy.
 */
function plainPage(status: number, title: string, message: string): Response {
  return new Response(htmlPage(title, `<h1>${title}</h1>\n<p>${message}</p>`), {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "Content-Security-Policy": PHONE_APP_CSP,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Serves one phone app request from the build.
 * @param request The request, whose URL is under `/app`.
 * @param assets The `ASSETS` binding, or undefined when no build is deployed.
 * @returns The response.
 */
export async function servePhoneApp(
  request: Request,
  assets: AssetsFetcher | undefined,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plainPage(405, "Not allowed", "The phone app only reads.");
  }

  if (assets === undefined) {
    return plainPage(
      503,
      "The phone app is not built",
      "The phone app has not been built into this deployment yet.",
    );
  }

  const url = new URL(request.url);
  const path = phoneAssetPath(url.pathname);

  if (path === null) {
    return plainPage(
      404,
      "Not found",
      "There is no phone page at this address.",
    );
  }

  let served = path;
  let response = await fetchBuild(assets, url, path);

  if (response.status === 404 && !namesAFile(path)) {
    served = PHONE_SHELL;
    response = await fetchBuild(assets, url, PHONE_SHELL);
  }

  if (response.status === 404) {
    return plainPage(
      404,
      "Not found",
      "There is no phone page at this address.",
    );
  }

  const headers = new Headers(response.headers);

  headers.set("Content-Security-Policy", PHONE_APP_CSP);
  headers.set("Cache-Control", cacheControlFor(served));
  headers.set("X-Content-Type-Options", "nosniff");

  return new Response(response.body, {
    status: response.status,
    headers,
  });
}

/**
 * Asks the binding for one build path.
 * @param assets The binding.
 * @param url The request URL, which supplies the origin.
 * @param path The build path.
 * @returns The binding's response.
 */
async function fetchBuild(
  assets: AssetsFetcher,
  url: URL,
  path: string,
): Promise<Response> {
  return assets.fetch(
    new Request(new URL(path, url.origin), { method: "GET" }),
  );
}
