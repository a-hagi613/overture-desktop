import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import type { IncomingMessage, ServerResponse } from "node:http";

import { parseJsonValue } from "../../engine/src/ats/greenhouse/reader.ts";
import type { JsonValue } from "../../engine/src/ats/greenhouse/reader.ts";
import type { WorkdayFetcher } from "../../engine/src/ats/workday/reader.ts";

/**
 * A local Workday tenant for the P13 tests (`docs/SPEC.md` §16, §20).
 *
 * It serves the PII-free fixture step pages in `fixtures/workday/` and the two CXS JSON endpoints the reader
 * calls, on a random port. Nothing here reaches the network, and no real tenant, account or application is ever
 * touched: the fixture records a submit only if a test clicks the button itself.
 */

const FIXTURE_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "fixtures",
  "workday",
);

/** The one posting the fixture board hosts. */
export const WORKDAY_FIXTURE_PATH =
  "Toronto-ON/Sample-Feature-Analyst_JR-000123";

const CXS_JOB = `/wday/cxs/sampleco/Sample_Careers/job/${WORKDAY_FIXTURE_PATH}`;

const CXS_JOBS = "/wday/cxs/sampleco/Sample_Careers/jobs";

/** What the fixture tenant observed while a test ran. */
export interface WorkdayFixtureState {
  formLoads: number;
  accountLoads: number;
  confirmationLoads: number;
  submissions: number;
  lastValues: Record<string, string>;
}

/** A running fixture tenant. */
export interface WorkdayFixtureTenant {
  url: string;
  state: WorkdayFixtureState;
  /** The CXS reader for this tenant, so a test reads the same JSON the fixture serves. */
  fetcher: WorkdayFetcher;
  close: () => Promise<void>;
}

function readFixture(file: string) {
  return readFileSync(join(FIXTURE_DIR, file), "utf8");
}

function readJsonFixture(file: string): JsonValue {
  return parseJsonValue(readFixture(file));
}

function html(response: ServerResponse, body: string, status = 200) {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(body);
}

function json(response: ServerResponse, body: JsonValue, status = 200) {
  response.writeHead(status, { "content-type": "application/json" });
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

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  state: WorkdayFixtureState,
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

  if (path === CXS_JOB) {
    json(response, readJsonFixture("job.json"));

    return;
  }

  if (path === CXS_JOBS && request.method === "POST") {
    json(response, readJsonFixture("board.json"));

    return;
  }

  if (path === "/apply/application") {
    state.formLoads += 1;
    html(response, readFixture("application.html"));

    return;
  }

  if (path === "/apply/account") {
    state.accountLoads += 1;
    html(response, readFixture("account.html"));

    return;
  }

  if (path === "/apply/account-done") {
    state.formLoads += 1;
    html(response, readFixture("account-done.html"));

    return;
  }

  if (path === "/apply/account-verify") {
    html(response, readFixture("account-verify.html"));

    return;
  }

  if (path === "/apply/verify-code") {
    html(response, readFixture("verify-code.html"));

    return;
  }

  if (path === "/apply/account-exists") {
    html(response, readFixture("account-exists.html"));

    return;
  }

  if (path === "/apply/account-locked") {
    html(response, readFixture("account-locked.html"));

    return;
  }

  if (path === "/apply/sign-in") {
    html(response, readFixture("sign-in.html"));

    return;
  }

  if (path === "/apply/confirmation") {
    state.confirmationLoads += 1;
    html(response, readFixture("confirmation.html"));

    return;
  }

  if (path === "/apply/submit" && request.method === "POST") {
    // Only a test that clicks the button itself can reach this; the adapter never does.
    state.submissions += 1;
    state.lastValues = Object.fromEntries(
      new URLSearchParams(await readBody(request)),
    );
    json(response, { ok: true });

    return;
  }

  html(
    response,
    "<!doctype html><html><body><p>This job posting is no longer available.</p></body></html>",
    404,
  );
}

async function handleSafely(
  request: IncomingMessage,
  response: ServerResponse,
  state: WorkdayFixtureState,
) {
  try {
    await handleRequest(request, response, state);
  } catch {
    response.writeHead(500, { "content-type": "text/plain" });
    response.end("fixture tenant error");
  }
}

/**
 * Starts the fixture tenant on `127.0.0.1` with a random port.
 *
 * @returns The base URL, the recorded state, a CXS fetcher bound to it, and a close function.
 */
export async function startWorkdayFixtureTenant(): Promise<WorkdayFixtureTenant> {
  const state: WorkdayFixtureState = {
    accountLoads: 0,
    confirmationLoads: 0,
    formLoads: 0,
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
  const url = `http://127.0.0.1:${String(port)}`;

  return {
    close: async () =>
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
    fetcher: async (requestUrl, init) => {
      const local = new URL(requestUrl);

      // The reader builds the CXS URL from the tenant's origin, so the port has to be swapped in.
      const response = await fetch(`${url}${local.pathname}${local.search}`, {
        body: init?.body ?? null,
        method: init?.method ?? "GET",
      });

      if (!response.ok) {
        return { json: null, status: response.status };
      }

      return {
        json: parseJsonValue(await response.text()),
        status: response.status,
      };
    },
    state,
    url,
  };
}
