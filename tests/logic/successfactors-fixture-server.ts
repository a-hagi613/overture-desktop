import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import type { IncomingMessage, ServerResponse } from "node:http";

import type { SuccessFactorsFetcher } from "../../engine/src/ats/successfactors/reader.ts";

/**
 * A local SuccessFactors career site for the P13 tests (`docs/SPEC.md` §16, §20).
 *
 * It serves the PII-free fixture pages in `fixtures/successfactors/` on a random port. Nothing reaches the
 * network, and no real tenant or candidate exists: the site records a submit only if a test clicks the button
 * itself.
 */

const FIXTURE_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "fixtures",
  "successfactors",
);

/** What the fixture career site observed while a test ran. */
export interface SuccessFactorsFixtureState {
  jobPageLoads: number;
  formLoads: number;
  accountLoads: number;
  confirmationLoads: number;
  submissions: number;
  lastValues: Record<string, string>;
}

/** A running fixture career site. */
export interface SuccessFactorsFixtureSite {
  url: string;
  state: SuccessFactorsFixtureState;
  /** The reader for this site, so a test reads the same HTML the fixture serves. */
  fetcher: SuccessFactorsFetcher;
  close: () => Promise<void>;
}

function readFixture(file: string) {
  return readFileSync(join(FIXTURE_DIR, file), "utf8");
}

function html(response: ServerResponse, body: string, status = 200) {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(body);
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
  state: SuccessFactorsFixtureState,
) {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;

  if (path === "/__fixture__/state") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(state));

    return;
  }

  if (path === "/career" && request.method === "GET") {
    state.jobPageLoads += 1;
    html(response, readFixture("job-page.html"));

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

  if (path === "/apply/register-sent") {
    html(response, readFixture("register-sent.html"));

    return;
  }

  if (path === "/apply/register-exists") {
    html(response, readFixture("register-exists.html"));

    return;
  }

  if (path === "/apply/otp") {
    html(response, readFixture("otp.html"));

    return;
  }

  if (path === "/apply/login") {
    html(response, readFixture("login.html"));

    return;
  }

  if (path === "/apply/thanks") {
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

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));

    return;
  }

  html(
    response,
    "<!doctype html><html><body><p>This job is no longer available.</p></body></html>",
    404,
  );
}

async function handleSafely(
  request: IncomingMessage,
  response: ServerResponse,
  state: SuccessFactorsFixtureState,
) {
  try {
    await handleRequest(request, response, state);
  } catch {
    response.writeHead(500, { "content-type": "text/plain" });
    response.end("fixture career site error");
  }
}

/**
 * Starts the fixture career site on `127.0.0.1` with a random port.
 *
 * @returns The base URL, the recorded state, a reader bound to it, and a close function.
 */
export async function startSuccessFactorsFixtureSite(): Promise<SuccessFactorsFixtureSite> {
  const state: SuccessFactorsFixtureState = {
    accountLoads: 0,
    confirmationLoads: 0,
    formLoads: 0,
    jobPageLoads: 0,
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
    fetcher: async (requestUrl) => {
      const local = new URL(requestUrl);

      // The reader builds the posting URL from the tenant's origin, so the port has to be swapped in.
      const response = await fetch(`${url}${local.pathname}${local.search}`);

      if (!response.ok) {
        return { html: null, status: response.status };
      }

      return { html: await response.text(), status: response.status };
    },
    state,
    url,
  };
}
