import type { z } from "zod";

/** Why an engine call failed: the engine answered with an error, or the answer broke the shared contract. */
export class EngineApiError extends Error {
  readonly status: number;
  readonly reason: "http" | "contract";

  constructor(status: number, reason: "http" | "contract", message: string) {
    super(message);
    this.name = "EngineApiError";
    this.status = status;
    this.reason = reason;
  }
}

export interface EngineClientOptions {
  /** The engine's loopback origin, for example `http://127.0.0.1:4777`. */
  baseUrl: string;
  /** The bearer token the shell hands the UI at start-up (`docs/SPEC.md` §15). */
  token: string;
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export interface EngineRequestOptions {
  body?: unknown;
}

export type HttpMethod = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

export interface EngineClient {
  request: <Schema extends z.ZodType>(
    method: HttpMethod,
    path: string,
    schema: Schema,
    options?: EngineRequestOptions,
  ) => Promise<z.output<Schema>>;
}

/**
 * A client for the engine's REST routes. Every call carries the bearer token, and every answer is checked
 * against the shared Zod contract before the UI sees it.
 * @param options The engine origin, the token and an optional fetch for tests.
 * @returns The client.
 */
export function createEngineClient(options: EngineClientOptions): EngineClient {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const origin = options.baseUrl.replace(/\/+$/u, "");

  return {
    async request(method, path, schema, requestOptions) {
      const headers = new Headers({
        authorization: `Bearer ${options.token}`,
        accept: "application/json",
      });

      const init: RequestInit = { method, headers };

      if (requestOptions?.body !== undefined) {
        headers.set("content-type", "application/json");
        init.body = JSON.stringify(requestOptions.body);
      }

      const response = await doFetch(`${origin}${path}`, init);

      if (!response.ok) {
        throw new EngineApiError(
          response.status,
          "http",
          `${method} ${path} failed with ${String(response.status)}`,
        );
      }

      const parsed = schema.safeParse(await response.json());

      if (!parsed.success) {
        throw new EngineApiError(
          response.status,
          "contract",
          `${method} ${path} answered outside its contract`,
        );
      }

      return parsed.data;
    },
  };
}
