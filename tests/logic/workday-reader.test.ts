import { describe, expect, test } from "bun:test";

import {
  createWorkdayFormReader,
  fetchWorkdayBoard,
  fetchWorkdayJob,
  parseWorkdayBoard,
  parseWorkdayJob,
} from "../../engine/src/ats/workday/reader.ts";
import {
  parseWorkdayPostingUrl,
  workdayCxsJobUrl,
  workdayCxsJobsUrl,
} from "../../engine/src/ats/workday/url.ts";
import {
  startWorkdayFixtureTenant,
  WORKDAY_FIXTURE_PATH,
} from "./workday-fixture-server.ts";

const POSTING_URL = `https://sampleco.wd5.myworkdayjobs.com/en-US/Sample_Careers/job/${WORKDAY_FIXTURE_PATH}`;

describe("§7.3 Workday posting URLs", () => {
  test("reads tenant, site and job path from a posting URL", () => {
    expect(parseWorkdayPostingUrl(POSTING_URL)).toEqual({
      jobPath: WORKDAY_FIXTURE_PATH,
      origin: "https://sampleco.wd5.myworkdayjobs.com",
      site: "Sample_Careers",
      tenant: "sampleco",
    });
  });

  test("accepts a site without a locale and a shardless tenant", () => {
    expect(
      parseWorkdayPostingUrl(
        "https://example.wd1.myworkdayjobs.com/External/job/Remote/Sample_Role_JR-1",
      ),
    ).toEqual({
      jobPath: "Remote/Sample_Role_JR-1",
      origin: "https://example.wd1.myworkdayjobs.com",
      site: "External",
      tenant: "example",
    });

    expect(
      parseWorkdayPostingUrl(
        "https://example.myworkdayjobs.com/External/details/Remote/Sample_Role_JR-1?q=1",
      )?.jobPath,
    ).toBe("Remote/Sample_Role_JR-1");
  });

  test("refuses a URL that is not one Workday posting", () => {
    expect(
      parseWorkdayPostingUrl("https://boards.greenhouse.io/sampleco"),
    ).toBeNull();
    expect(parseWorkdayPostingUrl("not a url")).toBeNull();
    expect(
      parseWorkdayPostingUrl(
        "https://sampleco.wd5.myworkdayjobs.com/en-US/Sample_Careers",
      ),
    ).toBeNull();
    expect(
      parseWorkdayPostingUrl(
        "https://sampleco.wd5.myworkdayjobs.com/en-US/Sample_Careers/job/",
      ),
    ).toBeNull();
  });

  test("builds the CXS endpoints from the parsed posting", () => {
    const target = parseWorkdayPostingUrl(POSTING_URL);

    if (target === null) {
      throw new Error("the fixture posting URL should parse");
    }

    expect(workdayCxsJobUrl(target)).toBe(
      "https://sampleco.wd5.myworkdayjobs.com/wday/cxs/sampleco/Sample_Careers/job/Toronto-ON/Sample-Feature-Analyst_JR-000123",
    );
    expect(workdayCxsJobsUrl(target)).toBe(
      "https://sampleco.wd5.myworkdayjobs.com/wday/cxs/sampleco/Sample_Careers/jobs",
    );
  });
});

describe("§8 Workday CXS reader", () => {
  test("parses a board listing", () => {
    const page = parseWorkdayBoard({
      jobPostings: [
        {
          bulletFields: ["JR-000123"],
          externalPath: WORKDAY_FIXTURE_PATH,
          locationsText: "Toronto, ON",
          postedOn: "Posted 3 Days Ago",
          title: "Sample Feature Analyst",
        },
      ],
      total: 1,
    });

    expect(page.total).toBe(1);
    expect(page.jobs).toEqual([
      {
        externalPath: WORKDAY_FIXTURE_PATH,
        locationsText: "Toronto, ON",
        postedOn: "Posted 3 Days Ago",
        requisitionId: "JR-000123",
        title: "Sample Feature Analyst",
      },
    ]);
  });

  test("parses a posting with its description and liveness flag", () => {
    const job = parseWorkdayJob({
      jobPostingInfo: {
        additionalLocations: [],
        canApply: false,
        country: { descriptor: "Canada" },
        externalUrl: POSTING_URL,
        jobDescription: "<p>Sample</p>",
        jobRequisitionId: "JR-000123",
        location: "Toronto, ON",
        startDate: "2026-01-05",
        timeType: "Full time",
        title: "Sample Feature Analyst",
      },
    });

    expect(job.canApply).toBe(false);
    expect(job.country).toBe("Canada");
    expect(job.description).toBe("<p>Sample</p>");
    expect(job.requisitionId).toBe("JR-000123");
    expect(job.title).toBe("Sample Feature Analyst");
  });

  test("keeps a posting open when the payload does not state a liveness flag", () => {
    const job = parseWorkdayJob({ jobPostingInfo: { title: "Sample Role" } });

    expect(job.canApply).toBe(true);
  });

  test("fails closed on a payload with no job posting instead of returning an empty job", () => {
    expect(() => parseWorkdayJob({})).toThrow("no job posting");
    expect(() => parseWorkdayJob({ jobPostingInfo: "nope" })).toThrow();
  });

  test("reads the fixture tenant's board and posting", async () => {
    const tenant = await startWorkdayFixtureTenant();

    try {
      const target = parseWorkdayPostingUrl(POSTING_URL);

      if (target === null) {
        throw new Error("the fixture posting URL should parse");
      }

      const board = await fetchWorkdayBoard(target, tenant.fetcher);

      expect(board?.total).toBe(2);
      expect(board?.jobs.map((job) => job.requisitionId)).toEqual([
        "JR-000123",
        "JR-000456",
      ]);

      const job = await fetchWorkdayJob(target, tenant.fetcher);

      expect(job?.canApply).toBe(true);
      expect(job?.additionalLocations).toEqual(["Montreal, QC"]);
      expect(job?.title).toBe("Sample Feature Analyst");
    } finally {
      await tenant.close();
    }
  });

  test("answers 404 as a gone posting, not a failure", async () => {
    const tenant = await startWorkdayFixtureTenant();

    try {
      const job = await fetchWorkdayJob(
        {
          jobPath: "Gone/Sample_Role_JR-9",
          origin: "https://sampleco.wd5.myworkdayjobs.com",
          site: "Sample_Careers",
          tenant: "sampleco",
        },
        tenant.fetcher,
      );

      expect(job).toBeNull();
    } finally {
      await tenant.close();
    }
  });

  test("reports the form as unavailable over HTTP instead of inventing fields", async () => {
    const read = await createWorkdayFormReader().read({
      postingId: "JR-000123",
      tenant: "sampleco",
    });

    expect(read.kind).toBe("unavailable");

    if (read.kind === "unavailable") {
      expect(read.detail).toContain("signs in");
    }
  });
});
