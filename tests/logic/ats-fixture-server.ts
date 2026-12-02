import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * A local fixture board for the bundle-A adapter tests (`docs/SPEC.md` §16, §20).
 *
 * It serves one family's PII-free fixtures in `fixtures/<family>/` on a random port and records every request.
 * No test ever reaches the network, and a fake submit endpoint is recorded but never clicked. `node:http`
 * keeps the board runnable under both `bun test` and the Playwright runner.
 */

const FIXTURES = join(import.meta.dirname, "..", "..", "fixtures");

/** One path the fixture board serves. */
export interface AtsFixtureRoute {
  /** The exact request path, for example `/sampleco/lever-1001/apply`. */
  path: string;
  /** The fixture file under `fixtures/<family>/`. */
  file: string;
  /** The response content type; defaults from the file extension. */
  contentType?: string | undefined;
  /** The HTTP method the route answers; defaults to GET. */
  method?: string | undefined;
  /** The response status; defaults to 200. */
  status?: number | undefined;
  /** A redirect target; when set, the status defaults to 303 and the body is empty. */
  location?: string | undefined;
}

/** What the fixture board observed while a test ran. */
export interface AtsFixtureState {
  requests: { body: string; method: string; path: string }[];
  /** The last submitted form body, recorded only if a test ever clicks Submit. */
  lastSubmission: string | null;
}

/** A running fixture board. */
export interface AtsFixtureBoard {
  url: string;
  state: AtsFixtureState;
  close: () => Promise<void>;
}

const FALLBACK_PAGE =
  "<!doctype html><html><body><p>This position is no longer accepting applications.</p></body></html>";

const portSchema = z.object({ port: z.number() });

function contentTypeFor(file: string) {
  if (file.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }

  if (file.endsWith(".js")) {
    return "text/javascript; charset=utf-8";
  }

  return "text/html; charset=utf-8";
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

function send(
  response: ServerResponse,
  body: string,
  contentType: string,
  status = 200,
) {
  response.writeHead(status, { "content-type": contentType });
  response.end(body);
}

/**
 * Starts one family's fixture board on `127.0.0.1` with a random port.
 *
 * @param family The fixture folder under `fixtures/`.
 * @param routes The paths the board answers.
 * @returns The base URL, the recorded state, and a close function.
 */
export async function startAtsFixtureBoard(
  family: string,
  routes: readonly AtsFixtureRoute[],
): Promise<AtsFixtureBoard> {
  const dir = join(FIXTURES, family);
  const state: AtsFixtureState = { lastSubmission: null, requests: [] };

  const byPath = new Map(routes.map((route) => [route.path, route]));

  const handler = async (
    request: IncomingMessage,
    response: ServerResponse,
  ) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const body = await readBody(request);

    state.requests.push({
      body,
      method: request.method ?? "GET",
      path: url.pathname,
    });

    if (
      url.pathname === "/fixture-runtime.js" &&
      existsSync(join(dir, "fixture-runtime.js"))
    ) {
      send(
        response,
        readFileSync(join(dir, "fixture-runtime.js"), "utf8"),
        contentTypeFor(".js"),
      );

      return;
    }

    const route = byPath.get(url.pathname);

    if (
      route !== undefined &&
      (route.method ?? "GET") === (request.method ?? "GET")
    ) {
      if (request.method === "POST") {
        state.lastSubmission = body;
      }

      if (route.location !== undefined) {
        response.writeHead(route.status ?? 303, {
          location: route.location,
        });
        response.end();

        return;
      }

      send(
        response,
        readFileSync(join(dir, route.file), "utf8"),
        route.contentType ?? contentTypeFor(route.file),
        route.status ?? 200,
      );

      return;
    }

    send(response, FALLBACK_PAGE, contentTypeFor(".html"), 404);
  };

  const server = createServer((request, response) => {
    void (async () => {
      try {
        await handler(request, response);
      } catch {
        send(response, "fixture board error", "text/plain; charset=utf-8", 500);
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const parsed = portSchema.safeParse(address);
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
