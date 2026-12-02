/**
 * The built web UI served by the engine (`docs/SPEC.md` §4.1, §5).
 *
 * The Tauri shell loads `http://127.0.0.1:<port>/` in its webview, so the engine is the origin the UI bundle,
 * its hashed assets and its SPA routes live on. API calls keep the bearer token; a browser navigation and a
 * `<script src>` cannot carry an Authorization header, so the static surface is guarded by the same loopback Host
 * and shell Origin checks and nothing else. A path is only ever read from inside `web/dist`.
 */

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";

/** The folder Tauri bundles the UI into, relative to the sidecar. */
export const WEB_RESOURCE_NAME = "web";

/** The file the SPA falls back to for a client-side route. */
export const INDEX_FILE = "index.html";

/** Where the UI may be found; every field is injectable so the packaged order is testable. */
export interface WebDistOptions {
  /** An explicit folder (the shell or a test passes it). */
  webDistDir?: string | null;
  /** The built executable; defaults to `process.execPath`. */
  executablePath?: string;
  /** The development checkout; defaults to `process.cwd()`. */
  cwd?: string;
}

/**
 * The candidates the packaged app checks, in order, before the development checkout.
 * @param executablePath The built executable.
 * @param cwd The development checkout root.
 * @returns The candidate folders.
 */
export function webDistCandidates(
  executablePath: string = process.execPath,
  cwd: string = process.cwd(),
): string[] {
  const executableDirectory = dirname(executablePath);

  return [
    join(executableDirectory, WEB_RESOURCE_NAME),
    join(executableDirectory, "..", "Resources", WEB_RESOURCE_NAME),
    join(executableDirectory, "resources", WEB_RESOURCE_NAME),
    join(cwd, "web", "dist"),
  ];
}

function hasIndex(directory: string): boolean {
  return existsSync(join(directory, INDEX_FILE));
}

/**
 * Resolves the built UI folder: an explicit option first, then the packaged sibling folders, then the dev build.
 * @param options The explicit folder and path overrides.
 * @returns The folder that holds `index.html`, or null when the engine has no UI to serve.
 */
export function resolveWebDistDir(options: WebDistOptions = {}): string | null {
  if (
    options.webDistDir !== undefined &&
    options.webDistDir !== null &&
    options.webDistDir !== ""
  ) {
    return hasIndex(options.webDistDir) ? options.webDistDir : null;
  }

  const found = webDistCandidates(options.executablePath, options.cwd).find(
    (candidate) => hasIndex(candidate),
  );

  return found ?? null;
}

function failure(status: 400 | 404, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

function isInside(root: string, candidate: string): boolean {
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;

  return candidate === root || candidate.startsWith(prefix);
}

function mimeTypeOf(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".css": {
      return "text/css; charset=utf-8";
    }

    case ".html": {
      return "text/html; charset=utf-8";
    }

    case ".js": {
      return "text/javascript; charset=utf-8";
    }

    case ".json":
    case ".map": {
      return "application/json; charset=utf-8";
    }

    case ".png": {
      return "image/png";
    }

    case ".svg": {
      return "image/svg+xml";
    }

    case ".webmanifest": {
      return "application/manifest+json";
    }

    case ".woff": {
      return "font/woff";
    }

    case ".woff2": {
      return "font/woff2";
    }

    default: {
      return "application/octet-stream";
    }
  }
}

function fileResponse(path: string, method: string): Response {
  const body = method === "HEAD" ? null : readFileSync(path);

  const headers = new Headers({
    "content-type": mimeTypeOf(path),
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "cache-control": path.endsWith(INDEX_FILE)
      ? "no-store"
      : "public, max-age=31536000, immutable",
  });

  if (body !== null) {
    headers.set("content-length", String(body.byteLength));
  }

  return new Response(body, { status: 200, headers });
}

/**
 * Reads one static request from the built UI.
 *
 * Rules: no `..`, no null byte, no path that resolves outside the folder (a symlink included); a missing file with
 * an extension is a 404; an extensionless path is a client-side route and falls back to `index.html`.
 *
 * @param webDistDir The built UI folder, or null when the engine has none.
 * @param urlPath The request's pathname.
 * @param method `GET` or `HEAD`.
 * @returns The file, the SPA fallback, or a JSON 404.
 */
export function serveWebDist(
  webDistDir: string | null,
  urlPath: string,
  method: string,
): Response {
  if (webDistDir === null) {
    return failure(
      404,
      "ui_not_bundled",
      "this engine build has no web UI bundled",
    );
  }

  if (method !== "GET" && method !== "HEAD") {
    return failure(404, "not_found", "no such engine route");
  }

  let decoded: string;

  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return failure(400, "invalid_path", "the path is not valid URL encoding");
  }

  if (decoded.includes("\u0000")) {
    return failure(400, "invalid_path", "the path contains a null byte");
  }

  const segments = decoded.split("/").filter((segment) => segment.length > 0);

  if (
    decoded.includes("\\") ||
    segments.some((segment) => segment.includes(".."))
  ) {
    return failure(
      400,
      "invalid_path",
      "the path may not traverse directories",
    );
  }

  const root = resolve(webDistDir);
  const relative = segments.join(sep);
  const candidate = resolve(root, relative === "" ? INDEX_FILE : relative);

  if (!isInside(root, candidate)) {
    return failure(400, "invalid_path", "the path leaves the UI folder");
  }

  const wantsIndex = segments.length === 0 || extname(relative) === "";
  const target = wantsIndex ? resolve(root, INDEX_FILE) : candidate;

  if (!existsSync(target)) {
    if (wantsIndex) {
      return failure(404, "ui_not_bundled", "the UI has no index.html");
    }

    return failure(404, "not_found", "no such asset");
  }

  let real: string;

  try {
    real = realpathSync(target);
  } catch {
    return failure(404, "not_found", "no such asset");
  }

  let realRoot: string;

  try {
    realRoot = realpathSync(root);
  } catch {
    return failure(404, "ui_not_bundled", "the UI folder disappeared");
  }

  if (!isInside(realRoot, real) || !statSync(real).isFile()) {
    return failure(404, "not_found", "no such asset");
  }

  return fileResponse(real, method);
}
