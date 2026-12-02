import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { adapterFor } from "@overture/engine/ats";
import { BUNDLE_A_ATS } from "@overture/shared/ats";
import {
  ASHBY_GRAPHQL_QUERY,
  ashbyApplyUrl,
  fetchAshbyForm,
  readAshbyGraphqlResponse,
} from "@overture/engine/ats/ashby/reader";
import {
  fetchLeverForm,
  readLeverFormHtml,
} from "@overture/engine/ats/lever/reader";
import {
  fetchPersonioForm,
  personioApplyUrl,
  readPersonioFormHtml,
} from "@overture/engine/ats/personio/reader";
import {
  fetchRecruiteeForm,
  readRecruiteeFormHtml,
  recruiteeApplyUrl,
} from "@overture/engine/ats/recruitee/reader";
import { readSmartRecruitersFormHtml } from "@overture/engine/ats/smartrecruiters/reader";
import {
  readTeamtailorFormHtml,
  teamtailorApplyUrl,
  fetchTeamtailorForm,
} from "@overture/engine/ats/teamtailor/reader";
import {
  fetchWorkableForm,
  readWorkableFormResponse,
} from "@overture/engine/ats/workable/reader";

import type { FormFetcher } from "@overture/engine/ats/portal/questions.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

function fixture(family: string, file: string) {
  return readFileSync(join(FIXTURES, family, file), "utf8");
}

const notFound: FormFetcher = async (url) =>
  await Promise.resolve({ body: "", status: 404, url });

const unreachable: FormFetcher = async (url) =>
  await Promise.reject(new Error(`offline: ${url}`));

describe("§7.3 Lever HTTP reader", () => {
  test("reads every control of the apply page", async () => {
    const read = await readLeverFormHtml(fixture("lever", "standard.html"));

    const byName = new Map(
      read.questions.map((question) => [question.fieldName, question] as const),
    );

    expect(read.formLoaded).toBe(true);
    expect(read.path).toBe("lever_html");
    expect(read.formSignature).not.toBe("");

    expect(byName.get("name")).toMatchObject({
      fieldType: "text",
      label: "Full name",
      required: true,
    });
    expect(byName.get("email")).toMatchObject({
      fieldType: "email",
      required: true,
    });
    expect(byName.get("phone")).toMatchObject({
      fieldType: "phone",
      required: false,
    });
    expect(byName.get("resume")).toMatchObject({
      fieldType: "file",
      required: true,
    });
    expect(byName.get("comments")).toMatchObject({ fieldType: "textarea" });
    expect(byName.get("work_auth")).toMatchObject({
      fieldType: "radio",
      label: "Are you legally authorized to work in Canada?",
      options: ["Yes", "No"],
      required: true,
    });
    expect(byName.get("skills[]")).toMatchObject({
      fieldType: "multiselect",
      options: ["TypeScript", "SQL", "Figma"],
    });
    expect(byName.get("hear_about")).toMatchObject({
      fieldType: "select",
      options: ["Job board", "LinkedIn", "Referral"],
    });
    expect(byName.has("selectedLocation")).toBe(false);
  });

  test("fetches the posting's /apply page and encodes the board and id", async () => {
    const requested: string[] = [];
    const body = fixture("lever", "standard.html");

    const fetcher: FormFetcher = async (url) => {
      requested.push(url);

      return await Promise.resolve({ body, status: 200, url });
    };

    const read = await fetchLeverForm(
      { atsJobId: "lever-1001", region: "eu", tenant: "sample co" },
      fetcher,
    );

    expect(requested).toEqual([
      "https://jobs.eu.lever.co/sample%20co/lever-1001/apply",
    ]);
    expect(read?.questions.length).toBeGreaterThan(5);
  });
});

describe("§7.3 Ashby GraphQL reader", () => {
  test("reads the application form and drops hidden fields", () => {
    const read = readAshbyGraphqlResponse(fixture("ashby", "form.json"));
    const names = read?.questions.map((question) => question.fieldName) ?? [];

    expect(read?.path).toBe("ashby_graphql");
    expect(names).toContain("_systemfield_name");
    expect(names).toContain("_systemfield_resume");
    expect(names).toContain("question_tools");
    expect(names).not.toContain("question_hidden");

    const yesNo = read?.questions.find(
      (question) => question.fieldName === "question_18",
    );

    expect(yesNo).toMatchObject({
      fieldType: "radio",
      options: ["Yes", "No"],
      required: true,
    });
  });

  test("asks GraphQL for the JSON field scalar, not its subfields", () => {
    // Ashby's schema exposes `field` as a JSON scalar; selecting its subfields fails validation on every posting.
    expect(ASHBY_GRAPHQL_QUERY).not.toMatch(/field\s*\{/u);
    expect(
      ASHBY_GRAPHQL_QUERY.match(/\bfield\b/gu)?.length ?? 0,
    ).toBeGreaterThan(0);
  });

  test("builds the /application apply URL from a posting URL", () => {
    expect(
      ashbyApplyUrl(
        "https://jobs.ashbyhq.com/sampleco/2402c412-9942-4b61-8295-82c644bd6782",
      ),
    ).toBe(
      "https://jobs.ashbyhq.com/sampleco/2402c412-9942-4b61-8295-82c644bd6782/application",
    );
    expect(
      ashbyApplyUrl(
        "https://jobs.ashbyhq.com/sampleco/2402c412-9942-4b61-8295-82c644bd6782/application",
      ),
    ).toBe(
      "https://jobs.ashbyhq.com/sampleco/2402c412-9942-4b61-8295-82c644bd6782/application",
    );
    expect(ashbyApplyUrl("https://example.test/not-ashby")).toBeNull();
  });

  test("returns null when Ashby answers with errors", () => {
    expect(
      readAshbyGraphqlResponse(
        JSON.stringify({ errors: [{ message: "no posting" }] }),
      ),
    ).toBeNull();
  });
});

describe("§7.3 Workable JSON reader", () => {
  test("reads the posting's form and drops structural fields", () => {
    const read = readWorkableFormResponse(fixture("workable", "form.json"));
    const names = read?.questions.map((question) => question.fieldName) ?? [];

    expect(read?.path).toBe("workable_form");
    expect(names).toContain("first_name");
    expect(names).toContain("resume");
    expect(names).not.toContain("heading");

    expect(
      read?.questions.find((question) => question.fieldName === "work_auth"),
    ).toMatchObject({
      fieldType: "radio",
      options: ["Yes", "No"],
      required: true,
    });
  });

  test("returns null for a body that is not a Workable form", () => {
    expect(readWorkableFormResponse("{}")).toBeNull();
  });
});

describe("§7.3 SmartRecruiters HTTP reader", () => {
  test("reads names, labels, options and required flags", async () => {
    const read = await readSmartRecruitersFormHtml(
      fixture("smartrecruiters", "standard.html"),
    );

    const byName = new Map(
      (read?.questions ?? []).map(
        (question) => [question.fieldName, question] as const,
      ),
    );

    expect(read?.path).toBe("smartrecruiters_html");
    expect(byName.get("firstName")).toMatchObject({
      label: "First name",
      required: true,
    });
    expect(byName.get("resume")).toMatchObject({
      fieldType: "file",
      required: true,
    });
    expect(byName.get("workAuth")).toMatchObject({
      fieldType: "radio",
      options: ["Yes", "No"],
    });
    expect(byName.get("hearAbout")).toMatchObject({
      fieldType: "select",
      options: ["Job board", "LinkedIn", "Referral"],
    });
  });
});

describe("§7.3 Teamtailor HTTP reader", () => {
  test("reads the candidate form with its canonical labels", async () => {
    const read = await readTeamtailorFormHtml(
      fixture("teamtailor", "standard.html"),
    );

    const byName = new Map(
      (read?.questions ?? []).map(
        (question) => [question.fieldName, question] as const,
      ),
    );

    expect(read?.path).toBe("teamtailor_html");
    expect(byName.get("candidate[first_name]")).toMatchObject({
      label: "First name",
      required: true,
    });
    expect(byName.get("candidate[resume]")).toMatchObject({
      fieldType: "file",
      label: "Resume",
    });
  });

  test("builds the /applications/new apply URL", () => {
    expect(teamtailorApplyUrl("https://sample.teamtailor.com/jobs/5001")).toBe(
      "https://sample.teamtailor.com/jobs/5001/applications/new",
    );
    expect(
      teamtailorApplyUrl(
        "https://sample.teamtailor.com/jobs/5001/applications/new",
      ),
    ).toBe("https://sample.teamtailor.com/jobs/5001/applications/new");
    expect(teamtailorApplyUrl("https://sample.example.com/other")).toBeNull();
  });

  test("fetches the /applications/new page", async () => {
    const requested: string[] = [];
    const body = fixture("teamtailor", "standard.html");

    const read = await fetchTeamtailorForm(
      "https://sample.teamtailor.com/jobs/5001",
      async (url) => {
        requested.push(url);

        return await Promise.resolve({ body, status: 200, url });
      },
    );

    expect(requested).toEqual([
      "https://sample.teamtailor.com/jobs/5001/applications/new",
    ]);
    expect(read?.questions.length).toBeGreaterThan(3);
  });
});

describe("§7.3 Recruitee HTTP reader", () => {
  test("reads the candidate form with its canonical labels", async () => {
    const read = await readRecruiteeFormHtml(
      fixture("recruitee", "standard.html"),
    );

    const byName = new Map(
      (read?.questions ?? []).map(
        (question) => [question.fieldName, question] as const,
      ),
    );

    expect(read?.path).toBe("recruitee_html");
    expect(byName.get("candidate[name]")).toMatchObject({
      label: "Full name",
      required: true,
    });
    expect(byName.get("candidate[cv]")).toMatchObject({
      fieldType: "file",
      label: "Resume",
    });
  });

  test("builds the /c/new apply URL", () => {
    expect(recruiteeApplyUrl("https://sample.recruitee.com/o/6001")).toBe(
      "https://sample.recruitee.com/o/6001/c/new",
    );
    expect(recruiteeApplyUrl("https://sample.example.com/o/6001/c/new")).toBe(
      "https://sample.example.com/o/6001/c/new",
    );
    expect(recruiteeApplyUrl("https://sample.example.com/jobs/1")).toBeNull();
  });

  test("reads the posting page first, then falls back to /c/new", async () => {
    const requested: string[] = [];
    const body = fixture("recruitee", "standard.html");

    const read = await fetchRecruiteeForm(
      "https://sample.recruitee.com/o/6001",
      async (url) => {
        requested.push(url);

        return await Promise.resolve({ body, status: 200, url });
      },
    );

    expect(requested).toEqual(["https://sample.recruitee.com/o/6001"]);
    expect(read?.questions.length).toBeGreaterThan(3);

    const fallback: string[] = [];

    const old = await fetchRecruiteeForm(
      "https://sample.recruitee.com/o/6001",
      async (url) => {
        fallback.push(url);

        return await Promise.resolve({
          body: url.endsWith("/c/new") ? body : "<html><body></body></html>",
          status: 200,
          url,
        });
      },
    );

    expect(fallback).toEqual([
      "https://sample.recruitee.com/o/6001",
      "https://sample.recruitee.com/o/6001/c/new",
    ]);
    expect(old?.questions.length).toBeGreaterThan(3);
  });
});

describe("§7.3 Personio HTTP reader", () => {
  test("reads the profile, document and custom fields", async () => {
    const read = await readPersonioFormHtml(
      fixture("personio", "standard.html"),
    );

    const byName = new Map(
      (read?.questions ?? []).map(
        (question) => [question.fieldName, question] as const,
      ),
    );

    expect(read?.path).toBe("personio_html");
    expect(byName.get("first_name")).toMatchObject({
      label: "First name",
      required: true,
    });
    expect(byName.get("documents.cv")).toMatchObject({
      fieldType: "file",
      label: "Resume",
    });
    expect(byName.get("available_from")).toMatchObject({ fieldType: "date" });
    expect(byName.get("custom_attribute_1")).toMatchObject({
      fieldType: "select",
      options: ["Job board", "LinkedIn", "Referral"],
    });
    expect(byName.get("custom_attribute_2")).toMatchObject({
      fieldType: "radio",
      options: ["Yes", "No"],
    });
    expect(byName.get("custom_attribute_3")).toMatchObject({
      fieldType: "multiselect",
    });
  });

  test("builds the /apply URL and keeps the language", () => {
    expect(personioApplyUrl("https://sample.jobs.personio.de/job/7001")).toBe(
      "https://sample.jobs.personio.de/job/7001/apply",
    );
    expect(
      personioApplyUrl("https://sample.jobs.personio.de/job/7001?language=de"),
    ).toBe("https://sample.jobs.personio.de/job/7001/apply?language=de");
    expect(
      personioApplyUrl("https://sample.jobs.personio.de/other"),
    ).toBeNull();
  });

  test("fetches the /apply page", async () => {
    const requested: string[] = [];
    const body = fixture("personio", "standard.html");

    const read = await fetchPersonioForm(
      "https://sample.jobs.personio.de/job/7001",
      async (url) => {
        requested.push(url);

        return await Promise.resolve({ body, status: 200, url });
      },
    );

    expect(requested).toEqual([
      "https://sample.jobs.personio.de/job/7001/apply",
    ]);
    expect(read?.questions.length).toBeGreaterThan(3);
  });
});

describe("§8.2 reader failures", () => {
  test("returns null when the board answers 404 instead of an empty form", async () => {
    expect(
      await fetchLeverForm(
        { atsJobId: "1", region: "us", tenant: "sampleco" },
        notFound,
      ),
    ).toBeNull();
    expect(
      await fetchAshbyForm({ atsJobId: "1", tenant: "sampleco" }, notFound),
    ).toBeNull();
    expect(await fetchWorkableForm({ atsJobId: "1" }, notFound)).toBeNull();
    expect(
      await fetchTeamtailorForm(
        "https://sample.teamtailor.com/jobs/1",
        notFound,
      ),
    ).toBeNull();
    expect(
      await fetchRecruiteeForm("https://sample.recruitee.com/o/1", notFound),
    ).toBeNull();
    expect(
      await fetchPersonioForm(
        "https://sample.jobs.personio.de/job/1",
        notFound,
      ),
    ).toBeNull();
  });
});

describe("§8.2 reader transport failures", () => {
  test("returns null when the board cannot be reached", async () => {
    expect(
      await fetchLeverForm(
        { atsJobId: "1", region: "us", tenant: "sampleco" },
        unreachable,
      ),
    ).toBeNull();
    expect(
      await fetchPersonioForm(
        "https://sample.jobs.personio.de/job/1",
        unreachable,
      ),
    ).toBeNull();
  });
});

describe("§21 bundle-A adapter registry", () => {
  test("registers every bundle-A family with a form selector", () => {
    for (const ats of BUNDLE_A_ATS) {
      const adapter = adapterFor(ats);

      expect(adapter?.ats).toBe(ats);
      expect(adapter?.formSelector.length).toBeGreaterThan(0);
    }
  });
});
