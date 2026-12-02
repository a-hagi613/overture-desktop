import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  createSuccessFactorsFormReader,
  fetchSuccessFactorsJob,
  parseSuccessFactorsJobPage,
  successFactorsStillOpen,
} from "../../engine/src/ats/successfactors/reader.ts";
import {
  parseSuccessFactorsPostingUrl,
  successFactorsJobUrl,
} from "../../engine/src/ats/successfactors/url.ts";
import { startSuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";

const postings = join(
  import.meta.dirname,
  "..",
  "..",
  "fixtures",
  "successfactors",
);

const jobPage = readFileSync(join(postings, "job-page.html"), "utf8");

const CLOSED_HTML = `<!doctype html><html><head>
<script type="application/ld+json">{"@type":"JobPosting","title":"Gone Role","validThrough":"2020-01-01"}</script>
</head><body></body></html>`;

describe("§7.3 SuccessFactors posting URLs", () => {
  test("reads the requisition from the classic career URL", () => {
    expect(
      parseSuccessFactorsPostingUrl(
        "https://careers.sampleco.com/career?company=sampleco&career_job_req_id=45678",
      ),
    ).toEqual({
      company: "sampleco",
      jobReqId: "45678",
      origin: "https://careers.sampleco.com",
    });
  });

  test("reads the requisition from a Career Site Builder path", () => {
    expect(
      parseSuccessFactorsPostingUrl(
        "https://careers.sampleco.com/job/Sample-Feature-Analyst/45678/",
      ),
    ).toEqual({
      company: "careers.sampleco.com",
      jobReqId: "45678",
      origin: "https://careers.sampleco.com",
    });
  });

  test("falls back to the host when the URL names no company", () => {
    expect(
      parseSuccessFactorsPostingUrl(
        "https://sampleco.successfactors.eu/career?career_job_req_id=12345-1",
      ),
    ).toEqual({
      company: "sampleco.successfactors.eu",
      jobReqId: "12345-1",
      origin: "https://sampleco.successfactors.eu",
    });
  });

  test("refuses a URL that is not one requisition", () => {
    expect(
      parseSuccessFactorsPostingUrl(
        "https://careers.sampleco.com/career?company=sampleco",
      ),
    ).toBeNull();
    expect(
      parseSuccessFactorsPostingUrl(
        "https://careers.sampleco.com/job/Sample-Feature-Analyst/",
      ),
    ).toBeNull();
    expect(parseSuccessFactorsPostingUrl("not a url")).toBeNull();
  });

  test("builds the classic posting URL", () => {
    expect(
      successFactorsJobUrl({
        company: "sampleco",
        jobReqId: "45678",
        origin: "https://careers.sampleco.com",
      }),
    ).toBe(
      "https://careers.sampleco.com/career?career_job_req_id=45678&company=sampleco",
    );
  });
});

describe("§8 SuccessFactors reader", () => {
  test("reads the JobPosting block without a browser", () => {
    expect(parseSuccessFactorsJobPage(jobPage)).toEqual({
      company: "Sample Company",
      datePosted: "2026-11-20",
      description:
        "<p>Work with a sample team on sample features.</p><p>Fixture text only.</p>",
      employmentType: "FULL_TIME",
      location: "Toronto, ON, CA",
      title: "Sample Feature Analyst",
      validThrough: "2027-02-01T23:59:00Z",
    });
  });

  test("returns null for a page without a JobPosting block", () => {
    expect(
      parseSuccessFactorsJobPage(
        "<html><body>No structured data here.</body></html>",
      ),
    ).toBeNull();
  });

  test("keeps a posting with a broken or missing closing date open", () => {
    const job = parseSuccessFactorsJobPage(jobPage);

    if (job === null) {
      throw new Error("the fixture page should parse");
    }

    expect(successFactorsStillOpen(job, "2026-12-01T00:00:00Z")).toBe(true);

    const closed = parseSuccessFactorsJobPage(CLOSED_HTML);

    if (closed === null) {
      throw new Error("the closed fixture page should parse");
    }

    expect(successFactorsStillOpen(closed, "2026-12-01T00:00:00Z")).toBe(false);
    expect(
      successFactorsStillOpen(
        { ...closed, validThrough: null },
        "2026-12-01T00:00:00Z",
      ),
    ).toBe(true);
  });

  test("reads the fixture career site, and a 404 as a gone posting", async () => {
    const site = await startSuccessFactorsFixtureSite();

    try {
      const job = await fetchSuccessFactorsJob(
        `${site.url}/career?company=sampleco&career_job_req_id=45678`,
        site.fetcher,
      );

      expect(job?.title).toBe("Sample Feature Analyst");
      expect(job?.location).toBe("Toronto, ON, CA");

      expect(
        await fetchSuccessFactorsJob(`${site.url}/gone`, site.fetcher),
      ).toBeNull();
    } finally {
      await site.close();
    }
  });

  test("reports the form as unavailable over HTTP instead of inventing fields", async () => {
    const read = await createSuccessFactorsFormReader().read({
      postingId: "45678",
      tenant: "sampleco",
    });

    expect(read.kind).toBe("unavailable");

    if (read.kind === "unavailable") {
      expect(read.detail).toContain("registers");
    }
  });
});
