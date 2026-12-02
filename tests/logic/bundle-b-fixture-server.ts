import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import type { IncomingMessage, ServerResponse } from "node:http";

import type { PortalQuestion } from "../../engine/src/ats/portal/html-form.ts";
import type {
  FormFetcher,
  FormHttpResponse,
} from "../../engine/src/ats/portal/questions.ts";

/**
 * The local boards the bundle B adapter tests run against (`docs/SPEC.md` §16, §20).
 *
 * One PII-free fixture set per family in `fixtures/<family>/`, served on a random port of `127.0.0.1`. A route
 * table per family keeps each board's own URL shape — BambooHR's `/careers/{id}`, Breezy's `/p/{id}/apply`,
 * JazzHR's `/apply/{token}/{slug}` — so the adapters' apply-URL rules are exercised, not bypassed. Nothing here
 * reaches the network, and the one fake submit endpoint is recorded only if a test clicks it (no test does).
 */

/** The bundle B families this fixture server can serve. */
export const BUNDLE_FIXTURE_FAMILIES = [
  "bamboohr",
  "breezy",
  "jazzhr",
  "pinpoint",
  "rippling",
  "gem",
  "jobvite",
] as const;

export type BundleFixtureFamily = (typeof BUNDLE_FIXTURE_FAMILIES)[number];

const FIXTURE_ROOT = join(import.meta.dirname, "..", "..", "fixtures");

type RouteKind = "form" | "page" | "confirmation" | "submit";

interface FixtureRoute {
  method: "GET" | "POST";
  path: string;
  file: string;
  kind: RouteKind;
  /** A real form post lands on the board's confirmation page; the fake board answers with this redirect. */
  redirectTo?: string | undefined;
}

const EMPTY_PAGE =
  "<!doctype html><html><body><p>This position is no longer accepting applications.</p></body></html>";

/** Each family's routes: the pages a plan can be pointed at, and the one fake submit endpoint. */
const ROUTES: Readonly<Record<BundleFixtureFamily, readonly FixtureRoute[]>> = {
  bamboohr: [
    { file: "apply.html", kind: "form", method: "GET", path: "/careers/101" },
    {
      file: "detail.json",
      kind: "page",
      method: "GET",
      path: "/careers/101/detail",
    },
    {
      file: "job-page.html",
      kind: "form",
      method: "GET",
      path: "/careers/102",
    },
    {
      file: "custom-fields.html",
      kind: "form",
      method: "GET",
      path: "/careers/103",
    },
    { file: "captcha.html", kind: "form", method: "GET", path: "/careers/104" },
    {
      file: "confirmation.html",
      kind: "confirmation",
      method: "GET",
      path: "/careers/101/thank-you",
    },
    {
      file: "confirmation.html",
      kind: "submit",
      method: "POST",
      path: "/careers/101/apply",
      redirectTo: "/careers/101/thank-you",
    },
  ],
  breezy: [
    {
      file: "apply.html",
      kind: "form",
      method: "GET",
      path: "/p/101-sample-feature-analyst/apply",
    },
    {
      file: "custom-fields.html",
      kind: "form",
      method: "GET",
      path: "/p/102-sample-analyst/apply",
    },
    {
      file: "captcha.html",
      kind: "form",
      method: "GET",
      path: "/p/104-sample-analyst/apply",
    },
    {
      file: "confirmation.html",
      kind: "confirmation",
      method: "GET",
      path: "/p/101-sample-feature-analyst/thanks",
    },
    {
      file: "confirmation.html",
      kind: "submit",
      method: "POST",
      path: "/p/101-sample-feature-analyst/apply",
    },
  ],
  jazzhr: [
    {
      file: "apply.html",
      kind: "form",
      method: "GET",
      path: "/apply/Tk9uQ2V4YW1wbGUx/Sample-Feature-Analyst",
    },
    {
      file: "custom-fields.html",
      kind: "form",
      method: "GET",
      path: "/apply/U2FtcGxlRGF0YTI/Sample-Data-Analyst",
    },
    {
      file: "captcha.html",
      kind: "form",
      method: "GET",
      path: "/apply/Q2FwdGNoYVNhbXBsZQ/Sample-Feature-Analyst",
    },
    {
      file: "confirmation.html",
      kind: "confirmation",
      method: "GET",
      path: "/apply/Tk9uQ2V4YW1wbGUx/Sample-Feature-Analyst/thank-you",
    },
    {
      file: "confirmation.html",
      kind: "submit",
      method: "POST",
      path: "/apply/Tk9uQ2V4YW1wbGUx/Sample-Feature-Analyst",
    },
  ],
  pinpoint: [
    {
      file: "apply.html",
      kind: "form",
      method: "GET",
      path: "/en/postings/abc-123/applications/new",
    },
    {
      file: "custom-fields.html",
      kind: "form",
      method: "GET",
      path: "/en/postings/def-456/applications/new",
    },
    {
      file: "captcha.html",
      kind: "form",
      method: "GET",
      path: "/en/postings/ghi-789/applications/new",
    },
    {
      file: "confirmation.html",
      kind: "confirmation",
      method: "GET",
      path: "/en/postings/abc-123/applications/thanks",
    },
    {
      file: "confirmation.html",
      kind: "submit",
      method: "POST",
      path: "/en/postings/abc-123/applications",
    },
  ],
  rippling: [
    {
      file: "apply.html",
      kind: "form",
      method: "GET",
      path: "/sample-company/jobs/RIP-1001/apply",
    },
    {
      file: "custom-fields.html",
      kind: "form",
      method: "GET",
      path: "/sample-company/jobs/RIP-1002/apply",
    },
    {
      file: "captcha.html",
      kind: "form",
      method: "GET",
      path: "/sample-company/jobs/RIP-1003/apply",
    },
    {
      file: "confirmation.html",
      kind: "confirmation",
      method: "GET",
      path: "/sample-company/jobs/RIP-1001/thanks",
    },
    {
      file: "confirmation.html",
      kind: "submit",
      method: "POST",
      path: "/sample-company/jobs/RIP-1001/apply",
    },
  ],
  gem: [
    {
      file: "apply.html",
      kind: "form",
      method: "GET",
      path: "/samplecompany/101/apply",
    },
    {
      file: "custom-fields.html",
      kind: "form",
      method: "GET",
      path: "/samplecompany/102/apply",
    },
    {
      file: "captcha.html",
      kind: "form",
      method: "GET",
      path: "/samplecompany/103/apply",
    },
    {
      file: "confirmation.html",
      kind: "confirmation",
      method: "GET",
      path: "/samplecompany/101/thanks",
    },
    {
      file: "confirmation.html",
      kind: "submit",
      method: "POST",
      path: "/samplecompany/101/apply",
    },
  ],
  jobvite: [
    {
      file: "apply.html",
      kind: "form",
      method: "GET",
      path: "/acme/job/JV-1001/apply",
    },
    {
      file: "custom-fields.html",
      kind: "form",
      method: "GET",
      path: "/acme/job/JV-1002/apply",
    },
    {
      file: "captcha.html",
      kind: "form",
      method: "GET",
      path: "/acme/job/JV-1003/apply",
    },
    {
      file: "closed.html",
      kind: "page",
      method: "GET",
      path: "/acme/job/JV-1004/apply",
    },
    {
      file: "confirmation.html",
      kind: "confirmation",
      method: "GET",
      path: "/acme/job/JV-1001/thanks",
    },
    {
      file: "confirmation.html",
      kind: "submit",
      method: "POST",
      path: "/acme/job/JV-1001/apply",
    },
  ],
};

/** What the fixture board observed while a test ran. */
export interface BundleFixtureState {
  formLoads: number;
  confirmationLoads: number;
  submissions: number;
  lastValues: Record<string, string>;
  lastContentType: string | null;
}

/** A running fixture board. */
export interface BundleFixtureBoard {
  url: string;
  state: BundleFixtureState;
  close: () => Promise<void>;
}

function readFixture(family: BundleFixtureFamily, file: string) {
  return readFileSync(join(FIXTURE_ROOT, family, file), "utf8");
}

function routeFor(
  family: BundleFixtureFamily,
  method: string,
  path: string,
): FixtureRoute | null {
  return (
    ROUTES[family].find(
      (route) => route.path === path && route.method === method,
    ) ?? null
  );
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

/**
 * The response a fixture board gives for one URL, without a socket, so a reader test can inject it as its
 * `FormFetcher`.
 *
 * @param family The board.
 * @param url The URL a reader asked for.
 * @returns The status and body, or null when the board has no such page.
 */
export function fixtureResponse(
  family: BundleFixtureFamily,
  url: string,
): FormHttpResponse | null {
  const { pathname } = new URL(url);
  const route = routeFor(family, "GET", pathname);

  if (route === null) {
    return null;
  }

  return { body: readFixture(family, route.file), status: 200, url };
}

/**
 * A `FormFetcher` over one family's fixture files, for the HTTP reader tests.
 *
 * @param family The board.
 * @returns A fetcher that never reaches the network.
 */
export function fixtureFetcher(family: BundleFixtureFamily): FormFetcher {
  return async (url) => {
    const response = fixtureResponse(family, url);

    return await Promise.resolve(
      response ?? { body: EMPTY_PAGE, status: 404, url },
    );
  };
}

/**
 * A fetcher that answers every request with a 404.
 *
 * @param url The URL a reader asked for.
 * @returns An empty 404 response for that URL.
 */
export const missingFetcher: FormFetcher = async (url) =>
  await Promise.resolve({ body: "", status: 404, url });

/**
 * The questions the apply browser reads from the two client-rendered fixture pages.
 *
 * Rippling and Gem render their form with JavaScript, so no HTTP read can see it (§8 step 2). These are exactly
 * the controls their Camoufox fixture suites read (`rippling-fixture.test.ts`, `gem-fixture.test.ts`); a prep test
 * supplies this as the browser read instead of starting a browser.
 */
export const FIXTURE_RENDERED_QUESTIONS: Readonly<
  Record<
    Extract<BundleFixtureFamily, "rippling" | "gem">,
    readonly PortalQuestion[]
  >
> = {
  rippling: [
    {
      fieldName: "firstName",
      fieldType: "text",
      label: "First Name",
      options: [],
      required: true,
    },
    {
      fieldName: "lastName",
      fieldType: "text",
      label: "Last Name",
      options: [],
      required: true,
    },
    {
      fieldName: "email",
      fieldType: "email",
      label: "Email",
      options: [],
      required: true,
    },
    {
      fieldName: "phone",
      fieldType: "phone",
      label: "Phone",
      options: [],
      required: false,
    },
    {
      fieldName: "hearAboutUs",
      fieldType: "select",
      label: "How did you hear about us?",
      options: ["Job board", "LinkedIn", "Referral"],
      required: false,
    },
    {
      fieldName: "country",
      fieldType: "text",
      label: "Country",
      options: [],
      required: false,
    },
    {
      fieldName: "workAuth",
      fieldType: "radio",
      label: "Are you legally authorised to work in Canada?",
      options: ["Yes", "No"],
      required: true,
    },
    {
      fieldName: "skills",
      fieldType: "multiselect",
      label: "Which tools do you use?",
      options: ["TypeScript", "SQL", "Figma"],
      required: false,
    },
    {
      fieldName: "resume",
      fieldType: "file",
      label: "Resume",
      options: [],
      required: true,
    },
  ],
  gem: [
    {
      fieldName: "first_name",
      fieldType: "text",
      label: "First Name",
      options: [],
      required: true,
    },
    {
      fieldName: "last_name",
      fieldType: "text",
      label: "Last Name",
      options: [],
      required: true,
    },
    {
      fieldName: "email",
      fieldType: "email",
      label: "Email",
      options: [],
      required: true,
    },
    {
      fieldName: "phone_number",
      fieldType: "phone",
      label: "Phone",
      options: [],
      required: false,
    },
    {
      fieldName: "hear_about_us",
      fieldType: "select",
      label: "How did you hear about us?",
      options: ["Job board", "LinkedIn", "Referral"],
      required: false,
    },
    {
      fieldName: "work_auth",
      fieldType: "radio",
      label: "Are you legally authorised to work in Canada?",
      options: ["Yes", "No"],
      required: true,
    },
    {
      fieldName: "skills",
      fieldType: "multiselect",
      label: "Which tools do you use?",
      options: ["TypeScript", "SQL", "Figma"],
      required: false,
    },
    {
      fieldName: "resume",
      fieldType: "file",
      label: "Resume",
      options: [],
      required: true,
    },
    {
      fieldName: "privacy_consent",
      fieldType: "checkbox",
      label: "I agree to the privacy policy",
      options: [],
      required: true,
    },
  ],
};

/** The path of each fixture page a test points a plan at, per family. */
export const FIXTURE_PAGES: Readonly<
  Record<
    BundleFixtureFamily,
    {
      apply: string;
      jobPage: string;
      custom: string;
      captcha: string;
      confirmation: string;
    }
  >
> = {
  bamboohr: {
    apply: "/careers/101",
    captcha: "/careers/104",
    confirmation: "/careers/101/thank-you",
    custom: "/careers/103",
    jobPage: "/careers/102",
  },
  breezy: {
    apply: "/p/101-sample-feature-analyst/apply",
    captcha: "/p/104-sample-analyst/apply",
    confirmation: "/p/101-sample-feature-analyst/thanks",
    custom: "/p/102-sample-analyst/apply",
    jobPage: "/p/101-sample-feature-analyst/apply",
  },
  jazzhr: {
    apply: "/apply/Tk9uQ2V4YW1wbGUx/Sample-Feature-Analyst",
    captcha: "/apply/Q2FwdGNoYVNhbXBsZQ/Sample-Feature-Analyst",
    confirmation: "/apply/Tk9uQ2V4YW1wbGUx/Sample-Feature-Analyst/thank-you",
    custom: "/apply/U2FtcGxlRGF0YTI/Sample-Data-Analyst",
    jobPage: "/apply/Tk9uQ2V4YW1wbGUx/Sample-Feature-Analyst",
  },
  pinpoint: {
    apply: "/en/postings/abc-123/applications/new",
    captcha: "/en/postings/ghi-789/applications/new",
    confirmation: "/en/postings/abc-123/applications/thanks",
    custom: "/en/postings/def-456/applications/new",
    jobPage: "/en/postings/abc-123/applications/new",
  },
  rippling: {
    apply: "/sample-company/jobs/RIP-1001/apply",
    captcha: "/sample-company/jobs/RIP-1003/apply",
    confirmation: "/sample-company/jobs/RIP-1001/thanks",
    custom: "/sample-company/jobs/RIP-1002/apply",
    jobPage: "/sample-company/jobs/RIP-1001/apply",
  },
  gem: {
    apply: "/samplecompany/101/apply",
    captcha: "/samplecompany/103/apply",
    confirmation: "/samplecompany/101/thanks",
    custom: "/samplecompany/102/apply",
    jobPage: "/samplecompany/101/apply",
  },
  jobvite: {
    apply: "/acme/job/JV-1001/apply",
    captcha: "/acme/job/JV-1003/apply",
    confirmation: "/acme/job/JV-1001/thanks",
    custom: "/acme/job/JV-1002/apply",
    jobPage: "/acme/job/JV-1004/apply",
  },
};

async function handleRequest(
  family: BundleFixtureFamily,
  request: IncomingMessage,
  response: ServerResponse,
  state: BundleFixtureState,
) {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");

  if (url.pathname === "/fixture-runtime.js") {
    response.writeHead(200, {
      "content-type": "text/javascript; charset=utf-8",
    });
    response.end(readFixture(family, "fixture-runtime.js"));

    return;
  }

  if (url.pathname === "/__fixture__/state") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(state));

    return;
  }

  const route = routeFor(family, request.method ?? "GET", url.pathname);

  if (route === null) {
    response.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    response.end(EMPTY_PAGE);

    return;
  }

  if (route.kind === "submit") {
    state.submissions += 1;
    state.lastContentType = request.headers["content-type"] ?? null;
    state.lastValues = Object.fromEntries(
      new URLSearchParams(await readBody(request)),
    );

    if (route.redirectTo !== undefined) {
      response.writeHead(303, { location: route.redirectTo });
      response.end();

      return;
    }

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));

    return;
  }

  if (route.kind === "confirmation") {
    state.confirmationLoads += 1;
  } else {
    state.formLoads += 1;
  }

  response.writeHead(200, {
    "content-type": route.file.endsWith(".json")
      ? "application/json"
      : "text/html; charset=utf-8",
  });
  response.end(readFixture(family, route.file));
}

async function handleSafely(
  family: BundleFixtureFamily,
  request: IncomingMessage,
  response: ServerResponse,
  state: BundleFixtureState,
) {
  try {
    await handleRequest(family, request, response, state);
  } catch {
    response.writeHead(500, { "content-type": "text/plain" });
    response.end("fixture board error");
  }
}

/**
 * Starts one family's fixture board on `127.0.0.1` with a random port.
 *
 * @param family The board to serve.
 * @returns The base URL, the recorded state, and a close function.
 */
export async function startBundleFixtureBoard(
  family: BundleFixtureFamily,
): Promise<BundleFixtureBoard> {
  const state: BundleFixtureState = {
    confirmationLoads: 0,
    formLoads: 0,
    lastContentType: null,
    lastValues: {},
    submissions: 0,
  };

  const server = createServer((request, response) => {
    void handleSafely(family, request, response, state);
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
