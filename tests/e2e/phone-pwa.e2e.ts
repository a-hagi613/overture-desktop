import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { join, normalize, sep } from "node:path";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { PHONE_APP_CSP, phoneAssetPath } from "../../server/src/phone-app.ts";

/**
 * The phone PWA as it actually ships (`docs/SPEC.md` §4.3, §13): the built files in `server/phone-dist`, served under
 * `/app` with the Worker's content policy. A real browser must register the service worker, control the page, and open
 * the app with the network off. The build takes a second, and only this spec pays for it, because the dev server has
 * no service worker at all.
 */

const REPO = join(import.meta.dirname, "..", "..");
const BUILD_DIR = join(REPO, "server", "phone-dist", "app");

const MIME = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".webmanifest", "application/manifest+json"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

/** The bound port of the test server. Parsed at the boundary rather than narrowed by hand. */
const AddressSchema = z.object({ port: z.number().int() });

let server: Server | undefined;
let origin = "";

/**
 * Reads one build file for a request path, applying the same shell fallback the Worker uses.
 * @param pathname The request path, under `/app`.
 * @returns The bytes and content type, or null for a real 404.
 */
function readBuildFile(
  pathname: string,
): { body: Buffer; type: string } | null {
  const mapped = phoneAssetPath(pathname);

  if (mapped === null) {
    return null;
  }

  const relative = mapped.slice("/app".length).replace(/^\/+/u, "");
  const file = normalize(join(BUILD_DIR, relative));
  const root = normalize(BUILD_DIR);

  if (file !== root && !file.startsWith(root + sep)) {
    return null;
  }

  const candidate = candidateFor(file, pathname);

  if (candidate === null) {
    return null;
  }

  const extension = candidate.slice(candidate.lastIndexOf("."));

  return {
    body: readFileSync(candidate),
    type: MIME.get(extension) ?? "application/octet-stream",
  };
}

/**
 * The file to answer with: the request's own file, the shell for a client route, or null for a missing asset.
 * @param file The resolved request file.
 * @param pathname The request path.
 * @returns The file to serve, or null.
 */
function candidateFor(file: string, pathname: string): string | null {
  if (statSync(file, { throwIfNoEntry: false })?.isFile()) {
    return file;
  }

  // A missing path with an extension is a real 404, never the shell.
  if (/\/[^/]*\.[^/]+$/u.test(pathname)) {
    return null;
  }

  return join(BUILD_DIR, "index.html");
}

test.beforeAll(async () => {
  const built = spawnSync("bun", ["run", "phone:build"], {
    cwd: REPO,
    encoding: "utf8",
  });

  if (built.status !== 0) {
    throw new Error(`the phone build failed:\n${built.stdout}${built.stderr}`);
  }

  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const file = readBuildFile(url.pathname);

    if (file === null) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");

      return;
    }

    response.writeHead(200, {
      "content-type": file.type,
      "content-security-policy": PHONE_APP_CSP,
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
    });
    response.end(file.body);
  });

  await new Promise<void>((resolve) => {
    server?.listen(0, "127.0.0.1", resolve);
  });

  const address = AddressSchema.safeParse(server.address());

  if (!address.success) {
    throw new Error("the phone build server did not bind a port");
  }

  origin = `http://127.0.0.1:${String(address.data.port)}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => {
    server?.close(() => {
      resolve();
    });
  });
});

test("the service worker registers, controls the page and opens the app offline", async ({
  context,
  page,
}) => {
  await page.goto(`${origin}/app/`);

  await expect(
    page.getByRole("heading", { name: "Pair this phone" }),
  ).toBeVisible();

  const state = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const names = await caches.keys();

    const perCache = await Promise.all(
      names.map(async (name) => {
        const cache = await caches.open(name);
        const requests = await cache.keys();

        return requests.map((request) => new URL(request.url).pathname);
      }),
    );

    const cached = perCache.flat();

    return {
      active: registration.active?.state ?? null,
      controller: navigator.serviceWorker.controller?.scriptURL ?? null,
      cached,
      scope: registration.scope,
    };
  });

  expect(state.active).toBe("activated");
  expect(state.scope).toBe(`${origin}/app/`);
  expect(state.controller).toBe(`${origin}/app/sw.js`);

  // The first online visit must leave the shell's own bundle behind, or an offline open is a blank page.
  expect(state.cached).toContain("/app/");
  expect(
    state.cached.some((path) => /^\/app\/assets\/index-.+\.js$/u.test(path)),
  ).toBe(true);
  expect(
    state.cached.some((path) => /^\/app\/assets\/index-.+\.css$/u.test(path)),
  ).toBe(true);

  await context.setOffline(true);
  await page.goto(`${origin}/app/ready`);

  await expect(
    page.getByRole("heading", { name: "Pair this phone" }),
  ).toBeVisible();
});
