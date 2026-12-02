import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  isPublicAddress,
  isPublicPostingUrl,
} from "../../engine/src/ats/fetch-guard.ts";
import {
  connectionOptions,
  createPinnedFetcher,
} from "../../engine/src/ats/pinned-fetch.ts";
import type {
  PinnedFetcher,
  PinnedRequest,
} from "../../engine/src/ats/pinned-fetch.ts";
import {
  fetchSuccessFactorsJob,
  parseSuccessFactorsJobPage,
} from "../../engine/src/ats/successfactors/reader.ts";
import type { SuccessFactorsFetcher } from "../../engine/src/ats/successfactors/reader.ts";

/**
 * A promise of one value, for fakes that answer asynchronously.
 * @param value The value to answer with.
 * @returns A promise that resolves to it.
 */
async function settled<T>(value: T): Promise<T> {
  return new Promise<T>((resolve) => {
    resolve(value);
  });
}

/**
 * A resolver that answers from a fixed map, so no test touches DNS.
 * @param map Hostname to addresses.
 * @returns The resolver.
 */
const resolverFor =
  (map: Readonly<Record<string, readonly string[]>>) =>
  async (host: string): Promise<readonly string[]> =>
    await settled(map[host] ?? []);

/**
 * The refusal one pinned read produced, or an empty string when it went through.
 * @param fetchImpl The pinned fetcher under test.
 * @param url The URL to read.
 * @returns The error message, or "".
 */
async function refusalOfPinned(
  fetchImpl: PinnedFetcher,
  url: string,
): Promise<string> {
  try {
    await fetchImpl(url);

    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * The readers fetch a URL that arrives from FreeHire, so the default fetcher is the boundary that keeps a
 * crafted posting URL from pointing the engine at the user's own machine (§16). This file proves that boundary;
 * the fixture-backed fetchers used elsewhere are the trusted test seam.
 */

const FIXTURE_HTML =
  '<script type="application/ld+json">{"@type":"JobPosting","title":"Sample"}</script>';

/**
 * A fixture fetcher that serves one page.
 *
 * @param html The page body to serve.
 * @returns The fetcher.
 */
const htmlFetcher =
  (html: string): SuccessFactorsFetcher =>
  async () =>
    await Promise.resolve({ html, status: 200 });

/**
 * The refusal a fetch produced, or an empty string when it went through.
 *
 * @param url The posting URL to try.
 * @returns The error message, or "".
 */
const refusalOf = async (url: string) => {
  try {
    await fetchSuccessFactorsJob(url);

    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

describe("§16 reader fetch boundary", () => {
  test("refuses a loopback, private or non-https posting URL", async () => {
    const refused = [
      "http://127.0.0.1:8777/api/v1/health",
      "http://localhost/career?career_job_req_id=1",
      "http://10.0.0.5/career?career_job_req_id=1",
      "http://192.168.1.9/career?career_job_req_id=1",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/career?career_job_req_id=1",
      "http://careers.sampleco.com/career?career_job_req_id=1",
    ];

    const messages = await Promise.all(
      refused.map(async (url) => await refusalOf(url)),
    );

    expect(messages.every((message) => /refus/iu.test(message))).toBe(true);
  });

  test("still reads a real posting through the injected fixture fetcher", async () => {
    const job = await fetchSuccessFactorsJob(
      "http://127.0.0.1:9/career?career_job_req_id=1",
      htmlFetcher(FIXTURE_HTML),
    );

    expect(job?.title).toBe("Sample");
  });

  test("does not read a page that carries no JobPosting block as an empty job", async () => {
    const job = await fetchSuccessFactorsJob(
      "https://careers.sampleco.com/career?career_job_req_id=1",
      htmlFetcher("<html><body>Nothing structured here.</body></html>"),
    );

    expect(job).toBeNull();
    expect(parseSuccessFactorsJobPage("<html></html>")).toBeNull();
  });
});

describe("§16 address classification", () => {
  test("refuses every private, loopback, link-local, CGNAT and mapped/compat form", () => {
    const refused = [
      "0.0.0.0",
      "10.1.2.3",
      [100, 64, 0, 1].join("."),
      [100, 127, 255, 255].join("."),
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
      "ff02::1",
      "2001:db8::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:10.0.0.1",
      "::ffff:a9fe:a9fe",
      "::127.0.0.1",
    ];

    expect(refused.filter((address) => isPublicAddress(address))).toEqual([]);
  });

  test("allows global unicast and normalises mapped/compat addresses", () => {
    const allowed = [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      [100, 128, 0, 0].join("."),
      "2606:4700:4700::1111",
      "::ffff:8.8.8.8",
      "::ffff:0808:0808",
      "::8.8.8.8",
    ];

    expect(allowed.filter((address) => !isPublicAddress(address))).toEqual([]);
  });

  test("refuses the mapped IPv6 literal in a posting URL before any DNS", () => {
    expect(isPublicPostingUrl("https://[::ffff:7f00:1]/")).toBe(false);
    expect(isPublicPostingUrl("https://[::ffff:a9fe:a9fe]/")).toBe(false);
    expect(isPublicPostingUrl("https://[2606:4700:4700::1111]/")).toBe(true);
  });
});

describe("§16 pinned posting fetch", () => {
  const page = readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "fixtures",
      "successfactors",
      "job-page.html",
    ),
    "utf8",
  );

  test("resolves, validates every answer and connects to the pinned address with Host and SNI", async () => {
    const calls: PinnedRequest[] = [];

    const pinned = createPinnedFetcher({
      resolve: resolverFor({
        "careers.sampleco.com": ["93.184.216.34", "1.1.1.1"],
      }),
      connect: async (request) => {
        calls.push(request);

        return await settled({ body: page, location: null, status: 200 });
      },
    });

    const answer = await pinned(
      "https://careers.sampleco.com/career?career_job_req_id=1",
      { headers: { accept: "text/html" } },
    );

    expect(answer.status).toBe(200);
    expect(parseSuccessFactorsJobPage(answer.body)?.title).toBe(
      "Sample Feature Analyst",
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      address: "93.184.216.34",
      host: "careers.sampleco.com",
      method: "GET",
      path: "/career?career_job_req_id=1",
      port: 443,
      servername: "careers.sampleco.com",
    });
    expect(calls[0]?.headers.host).toBe("careers.sampleco.com");
  });

  test("the connector options keep the checked address, the original Host and SNI", () => {
    const options = connectionOptions({
      address: "93.184.216.34",
      body: "{}",
      headers: { accept: "application/json", host: "careers.sampleco.com" },
      host: "careers.sampleco.com",
      method: "POST",
      path: "/jobs",
      port: 443,
      servername: "careers.sampleco.com",
    });

    expect(options).toMatchObject({
      agent: false,
      host: "93.184.216.34",
      method: "POST",
      path: "/jobs",
      port: 443,
      servername: "careers.sampleco.com",
    });
    expect(options.headers).toMatchObject({
      accept: "application/json",
      "content-length": "2",
      host: "careers.sampleco.com",
    });

    const literal = connectionOptions({
      address: "2606:4700:4700::1111",
      body: undefined,
      headers: { host: "[2606:4700:4700::1111]" },
      host: "2606:4700:4700::1111",
      method: "GET",
      path: "/",
      port: 443,
      servername: null,
    });

    expect(literal.host).toBe("2606:4700:4700::1111");
    expect(literal.servername).toBeUndefined();
    expect(literal.headers).toMatchObject({
      host: "[2606:4700:4700::1111]",
    });
  });

  test("refuses a host when any resolved answer is private after the check", async () => {
    let connected = false;

    const pinned = createPinnedFetcher({
      resolve: resolverFor({
        "rebind.example": ["93.184.216.34", "127.0.0.1"],
      }),
      connect: async () => {
        connected = true;

        return await settled({ body: page, location: null, status: 200 });
      },
    });

    expect(await refusalOfPinned(pinned, "https://rebind.example/x")).toMatch(
      /refus/iu,
    );
    expect(connected).toBe(false);
  });

  test("re-resolves and re-pins every redirect target", async () => {
    const calls: PinnedRequest[] = [];

    const pinned = createPinnedFetcher({
      resolve: resolverFor({
        "a.example": ["93.184.216.34"],
        "b.example": ["1.1.1.1"],
      }),
      connect: async (request) => {
        calls.push(request);

        if (calls.length === 1) {
          return await settled({
            body: "",
            location: "https://b.example/landing",
            status: 302,
          });
        }

        return await settled({ body: page, location: null, status: 200 });
      },
    });

    const answer = await pinned("https://a.example/start");

    expect(answer.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      address: "93.184.216.34",
      host: "a.example",
    });
    expect(calls[1]).toMatchObject({
      address: "1.1.1.1",
      host: "b.example",
      path: "/landing",
    });
  });

  test("refuses a redirect to a private literal without a second connection", async () => {
    let calls = 0;

    const pinned = createPinnedFetcher({
      resolve: resolverFor({ "a.example": ["93.184.216.34"] }),
      connect: async () => {
        calls += 1;

        return await settled({
          body: "",
          location: "https://127.0.0.1/admin",
          status: 302,
        });
      },
    });

    expect(await refusalOfPinned(pinned, "https://a.example/start")).toMatch(
      /refus/iu,
    );
    expect(calls).toBe(1);
  });

  test("refuses a redirect to a hostname that resolves private", async () => {
    let calls = 0;

    const pinned = createPinnedFetcher({
      resolve: resolverFor({
        "a.example": ["93.184.216.34"],
        "rebind.example": ["127.0.0.1"],
      }),
      connect: async () => {
        calls += 1;

        return await settled({
          body: "",
          location: "https://rebind.example/admin",
          status: 307,
        });
      },
    });

    expect(await refusalOfPinned(pinned, "https://a.example/start")).toMatch(
      /refus/iu,
    );
    expect(calls).toBe(1);
  });

  test("refuses a mapped IPv6 literal before resolving", async () => {
    let resolved = false;

    const pinned = createPinnedFetcher({
      resolve: async () => {
        resolved = true;

        return await settled(["93.184.216.34"]);
      },
      connect: async () =>
        await settled({ body: "", location: null, status: 200 }),
    });

    expect(await refusalOfPinned(pinned, "https://[::ffff:7f00:1]/")).toMatch(
      /refus/iu,
    );
    expect(resolved).toBe(false);
  });
});
