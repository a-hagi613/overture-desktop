import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * A local board cluster for the bundle C and D fixture suites (`docs/SPEC.md` §16, §20).
 *
 * It serves each family's PII-free fixture form from `fixtures/<family>/` on a random port and records the one
 * fake submit endpoint a test may post to. Nothing here reaches the network or a real ATS: the browser only ever
 * opens this server, and the only submission a test can make lands in memory and is thrown away.
 */

const FIXTURE_DIR = join(import.meta.dirname, "..", "..", "fixtures");

const NO_FORM_PAGE =
  "<!doctype html><html><body><p>This position is no longer accepting applications.</p></body></html>";

/** What the fixture board observed while a test ran. */
export interface PortalFixtureState {
  formLoads: number;
  submissions: number;
  lastFileName: string | null;
}

/** A running fixture board. */
export interface PortalFixtureBoard {
  url: string;
  state: PortalFixtureState;
  close: () => Promise<void>;
}

/** One family's pages on the fixture board. */
export interface PortalFixturePage {
  /** The fixture file's path inside `fixtures/`, e.g. `softgarden/apply.html`. */
  fixture: string;
  /** The posting URL's path, where a test opens the page. */
  jobPath: string;
  /** The apply URL's path the adapter navigates to, when the board has a separate one. */
  applyPath: string;
}

function html(response: ServerResponse, body: string, status = 200) {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(body);
}

function json(
  response: ServerResponse,
  body: PortalFixtureState | { ok: boolean },
) {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBodyBytes(request: IncomingMessage) {
  return await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];

    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });

    request.on("end", () => {
      resolve(Buffer.concat(chunks));
    });

    request.on("error", reject);
  });
}

async function recordSubmit(
  request: IncomingMessage,
  state: PortalFixtureState,
) {
  const body = await readBodyBytes(request);
  const fileMatch = /filename="(?<name>[^"]*)"/u.exec(body.toString("latin1"));

  state.lastFileName = fileMatch?.groups?.["name"] ?? null;
  state.submissions += 1;
}

const EXTRA_REQUIRED_FIELD = `<div class="form-field">
  <label for="current_job_title">What is your current job title?</label>
  <input id="current_job_title" name="current_job_title" type="text" required>
</div>`;

const CAPTCHA_WIDGET = `<div class="h-captcha" data-sitekey="fixture-site-key" style="display:block;width:303px;height:78px;border:1px solid #ccc">
  <iframe src="https://hcaptcha.invalid/fixture" title="captcha" style="width:303px;height:78px;border:0"></iframe>
</div>`;

function variantPage(fixtureHtml: string, variant: string | null) {
  if (variant === "none") {
    return NO_FORM_PAGE;
  }

  const inject = (block: string) => {
    // The application form is the last one on every fixture page (a decoy search or newsletter form may come
    // first), so the extra control goes before the final closing tag.
    const close = fixtureHtml.lastIndexOf("</form>");

    return close === -1
      ? fixtureHtml
      : `${fixtureHtml.slice(0, close)}${block}${fixtureHtml.slice(close)}`;
  };

  if (variant === "extra") {
    return inject(EXTRA_REQUIRED_FIELD);
  }

  if (variant === "captcha") {
    return inject(CAPTCHA_WIDGET);
  }

  if (variant === "silent") {
    return fixtureHtml.replace(
      /<form(?<attributes>[^>]*data-fixture-form[^>]*)>/iu,
      '<form$<attributes> data-confirmation="none">',
    );
  }

  if (variant === "no-submit") {
    return fixtureHtml.replace(
      /<button[^>]*type="submit"[^>]*>\s*Submit application\s*<\/button>/iu,
      "",
    );
  }

  return fixtureHtml;
}

const ESCAPES: ReadonlyMap<string, string> = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#39;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

/**
 * Escapes a value before it is reflected into a fixture page's HTML.
 *
 * @param value The text a fixture page will show.
 * @returns The text with the five HTML metacharacters replaced.
 */
const escapeHtml = (value: string) =>
  value.replaceAll(
    /["&'<>]/gu,
    (character) => ESCAPES.get(character) ?? character,
  );

/**
 * A posting page that carries only an Apply link, for the boards that serve the form elsewhere. Nothing from a
 * request is reflected here: the link target is the test's own page table entry, escaped anyway.
 *
 * @param applyPath The apply page the link points at.
 * @returns The posting page HTML.
 */
function postingPage(applyPath: string) {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Sample role</title></head>
  <body>
    <main>
      <h1>Sample role</h1>
      <p>Read the posting and apply when you are ready.</p>
      <a href="${escapeHtml(applyPath)}">Apply now</a>
    </main>
  </body>
</html>`;
}

/** The variant a fixture board serves, so a test can show one failure shape without new fixture files. */
export type PortalFixtureVariant =
  | "default"
  | "extra"
  | "captcha"
  | "none"
  /** The form posts, but the board never shows its confirmation copy (§6 maybe_submitted). */
  | "silent"
  /** The form has no submit control, so a submit was never clicked. */
  | "no-submit";

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pages: readonly PortalFixturePage[],
  state: PortalFixtureState,
  options: { variant?: PortalFixtureVariant },
) {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");

  if (url.pathname === "/fixture-runtime.js") {
    response.writeHead(200, {
      "content-type": "text/javascript; charset=utf-8",
    });
    response.end(readFileSync(join(FIXTURE_DIR, "fixture-runtime.js"), "utf8"));

    return;
  }

  if (url.pathname === "/__fixture__/state") {
    json(response, state);

    return;
  }

  if (url.pathname === "/api/submit" && request.method === "POST") {
    await recordSubmit(request, state);
    json(response, { ok: true });

    return;
  }

  const variant = options.variant ?? null;
  const page = pages.find((candidate) => candidate.jobPath === url.pathname);
  const apply = pages.find((candidate) => candidate.applyPath === url.pathname);

  if (page !== undefined && page.applyPath !== page.jobPath) {
    state.formLoads += 1;
    html(response, postingPage(page.applyPath));

    return;
  }

  const served = apply ?? page;

  if (served === undefined) {
    html(response, NO_FORM_PAGE, 404);

    return;
  }

  state.formLoads += 1;
  html(
    response,
    variantPage(
      readFileSync(join(FIXTURE_DIR, served.fixture), "utf8"),
      variant,
    ),
  );
}

/** How a fixture board serves its pages. */
export interface PortalFixtureBoardOptions {
  variant?: PortalFixtureVariant;
}

/**
 * Starts the fixture board for a set of families on `127.0.0.1` with a random port.
 *
 * @param pages The families' pages to serve.
 * @param options The failure shape every served form should show, when a test asked for one.
 * @returns The base URL, the recorded state and a close function.
 */
export async function startPortalFixtureBoard(
  pages: readonly PortalFixturePage[],
  options: PortalFixtureBoardOptions = {},
): Promise<PortalFixtureBoard> {
  const state: PortalFixtureState = {
    formLoads: 0,
    lastFileName: null,
    submissions: 0,
  };

  const server = createServer((request, response) => {
    const answer = async () => {
      try {
        await handleRequest(request, response, pages, state, options);
      } catch {
        response.writeHead(500, { "content-type": "text/plain" });
        response.end("fixture board error");
      }
    };

    void answer();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const parsed = z.object({ port: z.number() }).safeParse(address);

  return {
    close: async () =>
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
    state,
    url: `http://127.0.0.1:${String(parsed.success ? parsed.data.port : 0)}`,
  };
}
