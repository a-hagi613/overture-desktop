import { describe, expect, test } from "bun:test";

import {
  fetchSuccessFactorsJob,
  parseSuccessFactorsJobPage,
} from "../../engine/src/ats/successfactors/reader.ts";
import type { SuccessFactorsFetcher } from "../../engine/src/ats/successfactors/reader.ts";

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
