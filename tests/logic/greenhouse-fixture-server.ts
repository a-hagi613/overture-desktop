import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import type { IncomingMessage, ServerResponse } from "node:http";

import type { JsonValue } from "../../engine/src/ats/greenhouse/reader.ts";

/**
 * A local Greenhouse board for the P8 tests (`docs/SPEC.md` §16, §20).
 *
 * It serves the PII-free fixture forms in `fixtures/greenhouse/` on a random port, records the one fake submit
 * endpoint a test may click, and never reaches the network. The browser only ever opens this server, so no real
 * application is ever submitted from a test machine. `node:http` keeps the board runnable under both `bun test`
 * and the Playwright runner.
 */

const FIXTURE_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "fixtures",
  "greenhouse",
);

/** The fixture file behind each posting id. */
const POSTINGS = new Map([
  ["7006005001", "standard.html"],
  ["7006005002", "custom-fields.html"],
  ["7006005004", "captcha.html"],
  ["7006005005", "phone-row.html"],
  ["7006005006", "uploaded.html"],
  ["7006005007", "upload-error.html"],
  ["7006005008", "captcha-badge.html"],
  ["7006005003", "captcha-recaptcha.html"],
  ["7006005010", "captcha-solvable.html"],
]);

/** A fixture posting that serves a job description with an Apply link instead of the form. */
const SEARCH_PAGE_JOB = "7006005009";

const FALLBACK_PAGE =
  "<!doctype html><html><body><p>This position is no longer accepting applications.</p></body></html>";

const valuesSchema = z.record(z.string(), z.string());

const jobApplicationSchema = z.object({ job_application: valuesSchema });

/** What the fixture board observed while a test ran. */
export interface GreenhouseFixtureState {
  formLoads: number;
  confirmationLoads: number;
  submissions: number;
  lastValues: Record<string, string>;
  lastContentType: string | null;
}

/** A running fixture board. */
export interface GreenhouseFixtureBoard {
  url: string;
  state: GreenhouseFixtureState;
  close: () => Promise<void>;
}

function readFixture(file: string) {
  return readFileSync(join(FIXTURE_DIR, file), "utf8");
}

function html(response: ServerResponse, body: string, status = 200) {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(body);
}

function json(response: ServerResponse, body: JsonValue) {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage) {
  return await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];

    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
  });
}

async function recordBody(request: IncomingMessage) {
  const contentType = request.headers["content-type"];
  const body = await readBody(request);

  if (contentType?.includes("application/json") === true) {
    const parsed = jobApplicationSchema.safeParse(JSON.parse(body));

    return parsed.success ? parsed.data.job_application : {};
  }

  return Object.fromEntries(new URLSearchParams(body));
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  state: GreenhouseFixtureState,
) {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;

  if (path === "/fixture-runtime.js") {
    response.writeHead(200, {
      "content-type": "text/javascript; charset=utf-8",
    });
    response.end(readFixture("fixture-runtime.js"));

    return;
  }

  if (path === "/__fixture__/state") {
    json(response, { ...state });

    return;
  }

  if (path === "/__fixture__/values" && request.method === "POST") {
    state.lastValues = valuesSchema.parse(JSON.parse(await readBody(request)));
    json(response, { recorded: true });

    return;
  }

  const embedToken = url.searchParams.get("for");
  const embedJob = url.searchParams.get("token");

  if (path === "/embed/job_app" && embedToken !== null && embedJob !== null) {
    state.formLoads += 1;
    html(response, readFixture(POSTINGS.get(embedJob) ?? "standard.html"));

    return;
  }

  const match = /^\/sampleco\/jobs\/(?<job>[0-9]+)(?<rest>\/[a-z]+)?$/u.exec(
    path,
  );

  if (match?.groups === undefined) {
    html(response, FALLBACK_PAGE, 404);

    return;
  }

  const job = match.groups["job"] ?? "";
  const rest = match.groups["rest"] ?? "";

  if (job === SEARCH_PAGE_JOB && rest === "") {
    state.formLoads += 1;
    html(response, readFixture("job-page.html"));

    return;
  }

  if (rest === "/confirmation") {
    state.confirmationLoads += 1;
    html(response, readFixture("confirmation.html"));

    return;
  }

  if (rest === "/application" && request.method === "POST") {
    state.submissions += 1;
    state.lastContentType = request.headers["content-type"] ?? null;
    state.lastValues = await recordBody(request);

    // A real Greenhouse form navigates to its confirmation page. A plain browser form post (urlencoded or
    // multipart) gets the same 303 here, while a test posting JSON still receives a JSON receipt.
    if (state.lastContentType?.includes("json") !== true) {
      const confirmation = path.replace(/\/application$/u, "/confirmation");

      response.writeHead(303, { location: confirmation });
      response.end();

      return;
    }

    json(response, { ok: true, path: `${path}/confirmation` });

    return;
  }

  state.formLoads += 1;
  html(response, readFixture(POSTINGS.get(job) ?? "standard.html"));
}

async function handleSafely(
  request: IncomingMessage,
  response: ServerResponse,
  state: GreenhouseFixtureState,
) {
  try {
    await handleRequest(request, response, state);
  } catch {
    response.writeHead(500, { "content-type": "text/plain" });
    response.end("fixture board error");
  }
}

/**
 * Starts the fixture board on `127.0.0.1` with a random port.
 *
 * @returns The base URL, the recorded state, and a close function.
 */
export async function startGreenhouseFixtureBoard(): Promise<GreenhouseFixtureBoard> {
  const state: GreenhouseFixtureState = {
    confirmationLoads: 0,
    formLoads: 0,
    lastContentType: null,
    lastValues: {},
    submissions: 0,
  };

  const server = createServer((request, response) => {
    void handleSafely(request, response, state);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const parsed = z.object({ port: z.number() }).safeParse(address);
  const port = parsed.success ? parsed.data.port : 0;

  return {
    close: async () =>
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
    state,
    url: `http://127.0.0.1:${String(port)}`,
  };
}
