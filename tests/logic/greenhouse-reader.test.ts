import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  fetchGreenhouseQuestions,
  flattenGreenhouseQuestions,
  greenhouseFieldTypeOf,
  parseGreenhouseBoard,
  parseGreenhouseJobContent,
  parseGreenhouseQuestions,
  parseJsonValue,
} from "@overture/engine/ats/greenhouse/reader";
import { greenhouseBoardUrl } from "@overture/engine/ats/greenhouse/board-url";
import { adapterFor, greenhouseAdapter } from "@overture/engine/ats";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures", "greenhouse");

function fixture(name: string) {
  return parseJsonValue(readFileSync(join(FIXTURES, name), "utf8"));
}

describe("§7.3 Greenhouse board reader", () => {
  test("parses a board's job list", () => {
    const jobs = parseGreenhouseBoard(fixture("board.json"));

    expect(jobs).toHaveLength(2);

    expect(jobs[0]).toEqual({
      absoluteUrl: "https://job-boards.greenhouse.io/sampleco/jobs/7006005001",
      companyName: "Sample Company",
      firstPublished: "2026-10-01T09:00:00-04:00",
      id: "7006005001",
      location: "Toronto, Ontario, Canada",
      title: "Sample Feature Analyst",
      updatedAt: "2026-11-01T10:00:00-04:00",
    });
  });

  test("parses one posting's content and departments", () => {
    const job = parseGreenhouseJobContent(fixture("job-content.json"));

    expect(job.id).toBe("7006005001");
    expect(job.content).toContain("Sample posting text");
    expect(job.departments).toEqual(["Product"]);
  });

  test("rejects a board payload that is not a job list", () => {
    expect(() =>
      parseGreenhouseBoard({ jobs: [{ title: "No id" }] }),
    ).toThrow();
  });
});

describe("§10.4 Greenhouse hosted form metadata", () => {
  test("maps every Greenhouse field type onto a fillable kind", () => {
    expect(greenhouseFieldTypeOf("input_text")).toBe("text");
    expect(greenhouseFieldTypeOf("textarea")).toBe("textarea");
    expect(greenhouseFieldTypeOf("input_file")).toBe("file");
    expect(greenhouseFieldTypeOf("input_email")).toBe("email");
    expect(greenhouseFieldTypeOf("input_phone")).toBe("phone");
    expect(greenhouseFieldTypeOf("input_url")).toBe("url");
    expect(greenhouseFieldTypeOf("input_number")).toBe("number");
    expect(greenhouseFieldTypeOf("input_date")).toBe("date");
    expect(greenhouseFieldTypeOf("multi_value_single_select")).toBe("select");
    expect(greenhouseFieldTypeOf("multi_value_multi_select")).toBe(
      "multiselect",
    );
    expect(greenhouseFieldTypeOf("input_radio")).toBe("radio");
    expect(greenhouseFieldTypeOf("input_checkbox")).toBe("checkbox");
    expect(greenhouseFieldTypeOf("input_custom_widget")).toBeNull();
  });

  test("parses a question set with options and required flags", () => {
    const set = parseGreenhouseQuestions(fixture("questions.json"));

    expect(set.jobId).toBe("7006005001");
    expect(set.questions.length).toBeGreaterThan(10);

    const country = set.questions.find(
      (question) => question.label === "Country",
    );

    expect(country).toMatchObject({ required: true });
    expect(country?.fields[0]).toMatchObject({
      fieldType: "select",
      name: "question_country",
      rawType: "multi_value_single_select",
      values: [
        { label: "Canada" },
        { label: "United Kingdom" },
        { label: "United States" },
      ],
    });
  });

  test("keeps a resume question's upload and text box as two fields", () => {
    const set = parseGreenhouseQuestions(fixture("questions.json"));

    const resume = set.questions.find(
      (question) => question.label === "Resume/CV",
    );

    expect(resume?.fields.map((field) => field.fieldType)).toEqual([
      "file",
      "textarea",
    ]);
  });

  test("drops controls the filler cannot answer instead of guessing", () => {
    const set = parseGreenhouseQuestions({
      id: 1,
      questions: [
        {
          fields: [
            { name: "mystery", type: "input_custom_widget", values: [] },
            { name: "first_name", type: "input_text", values: [] },
          ],
          label: "Mixed question",
          required: false,
        },
      ],
    });

    expect(set.questions[0]?.fields.map((field) => field.name)).toEqual([
      "mystery",
      "first_name",
    ]);
    expect(
      flattenGreenhouseQuestions(set).map((field) => field.fieldName),
    ).toEqual(["first_name"]);
  });

  test("requires only the first control of a question with several fields", () => {
    const fields = flattenGreenhouseQuestions(
      parseGreenhouseQuestions(fixture("questions.json")),
    );

    const resume = fields
      .filter((field) => field.label === "Resume/CV")
      .map((field) => [field.fieldName, field.required]);

    expect(resume).toEqual([
      ["resume", true],
      ["resume_text", false],
    ]);
  });

  test("flattens the question set into fillable form fields", () => {
    const set = parseGreenhouseQuestions(fixture("questions.json"));
    const fields = flattenGreenhouseQuestions(set);

    expect(fields.find((field) => field.fieldName === "email")).toEqual({
      fieldName: "email",
      fieldType: "email",
      label: "Email",
      options: [],
      required: true,
    });

    expect(
      fields.find((field) => field.fieldName === "question_country")?.options,
    ).toEqual(["Canada", "United Kingdom", "United States"]);
  });

  test("accepts a posting with no questions", () => {
    expect(
      parseGreenhouseQuestions(fixture("questions-empty.json")).questions,
    ).toEqual([]);
  });
});

const notFoundFetcher = async () =>
  await Promise.resolve({ json: null, status: 404 });

const serverErrorFetcher = async () =>
  await Promise.resolve({ json: null, status: 500 });

describe("§7.3 Greenhouse question fetch", () => {
  test("requests the posting's questions with questions=true", async () => {
    const requested: string[] = [];
    const response = fixture("questions.json");

    const fetcher = async (url: string) => {
      requested.push(url);

      return await Promise.resolve({ json: response, status: 200 });
    };

    const set = await fetchGreenhouseQuestions(
      "sampleco",
      "7006005001",
      fetcher,
    );

    expect(requested).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/sampleco/jobs/7006005001?questions=true",
    ]);
    expect(set?.jobId).toBe("7006005001");
  });

  test("returns null when the posting is gone", async () => {
    const set = await fetchGreenhouseQuestions(
      "sampleco",
      "1",
      notFoundFetcher,
    );

    expect(set).toBeNull();
  });

  test("throws on a board error rather than reporting no questions", async () => {
    let message = "";

    try {
      await fetchGreenhouseQuestions("sampleco", "1", serverErrorFetcher);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }

    expect(message).toContain("500");
  });

  test("encodes the board token and posting id", async () => {
    const requested: string[] = [];

    const fetcher = async (url: string) => {
      requested.push(url);

      return await Promise.resolve({
        json: { id: "a/b", questions: [] },
        status: 200,
      });
    };

    await fetchGreenhouseQuestions("sample co", "a/b", fetcher);

    expect(requested[0]).toBe(
      "https://boards-api.greenhouse.io/v1/boards/sample%20co/jobs/a%2Fb?questions=true",
    );
  });
});

describe("§7.3 Greenhouse form URL", () => {
  test("builds the US and EU embed URLs", () => {
    expect(
      greenhouseBoardUrl({
        atsJobId: "7006005001",
        boardToken: "sampleco",
        origin: undefined,
        region: "us",
      }),
    ).toBe(
      "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001",
    );

    expect(
      greenhouseBoardUrl({
        atsJobId: "1",
        boardToken: "eu-sample",
        origin: undefined,
        region: "eu",
      }),
    ).toBe(
      "https://job-boards.eu.greenhouse.io/embed/job_app?for=eu-sample&token=1",
    );
  });

  test("uses the origin override for a fixture board", () => {
    expect(
      greenhouseBoardUrl({
        atsJobId: "7006005001",
        boardToken: "sampleco",
        origin: "http://127.0.0.1:4000",
        region: "us",
      }),
    ).toBe("http://127.0.0.1:4000/embed/job_app?for=sampleco&token=7006005001");
  });
});

describe("§21 adapter registry", () => {
  test("registers Greenhouse, the bundle-A families and the shipped bundles after it", () => {
    expect(adapterFor("greenhouse")).toBe(greenhouseAdapter);
    expect(adapterFor("lever")?.ats).toBe("lever");
    expect(adapterFor("bamboohr")?.ats).toBe("bamboohr");
  });
});
