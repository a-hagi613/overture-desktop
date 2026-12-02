import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import {
  checkPostingLive,
  createGreenhouseQuestionsReader,
  parseGreenhouseQuestions,
  readFormWithCache,
} from "@overture/engine/prep/form-read";
import type { CachedFormRead } from "@overture/engine/prep/form-read";
import type { FormPlan, FormRead } from "@overture/engine/prep/form.ts";
import type { HttpSend } from "@overture/engine/prep/http";
import {
  formSignature,
  memoryPlanCache,
} from "@overture/engine/prep/plan-cache";

const root = join(import.meta.dir, "..", "..");

const fixtureSchema = z.object({
  questions: z.array(
    z.object({
      label: z.string(),
      required: z.boolean().optional(),
      fields: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          values: z.array(z.object({ label: z.string() })).optional(),
        }),
      ),
    }),
  ),
});

const payload = fixtureSchema.parse(
  JSON.parse(
    readFileSync(join(root, "fixtures/prep/greenhouse-questions.json"), "utf8"),
  ),
);

async function settled<T>(value: T): Promise<T> {
  return await Promise.resolve(value);
}

function htmlSender(html: string, status = 200): HttpSend {
  return async () => {
    const body = await settled(html);

    return new Response(body, { status });
  };
}

function jsonSender(value: z.output<typeof fixtureSchema>): HttpSend {
  return async () => {
    const body = await settled(value);

    return Response.json(body);
  };
}

function failingSender(): HttpSend {
  return async () => {
    await settled(null);

    throw new Error("offline");
  };
}

function planOf(read: FormRead | CachedFormRead): FormPlan {
  if (read.kind !== "questions") {
    throw new Error(`expected a read form, got: ${read.detail}`);
  }

  return read.plan;
}

function cachedOf(read: FormRead | CachedFormRead): boolean {
  return read.kind === "questions" && "cached" in read ? read.cached : false;
}

describe("§8 step 1: re-check the ATS page is live", () => {
  test("a page that still shows the apply form is live", async () => {
    const verdict = await checkPostingLive({
      send: htmlSender("<form id='application_form'></form>"),
      url: "https://boards.greenhouse.io/exampleco/jobs/4521",
    });

    expect(verdict).toEqual({
      state: "live",
      detail: "the page has an apply form",
    });
  });

  test("404 and 410 close the posting", async () => {
    const verdicts = await Promise.all(
      [404, 410].map(
        async (status) =>
          await checkPostingLive({
            send: htmlSender("gone", status),
            url: "https://boards.greenhouse.io/exampleco/jobs/4521",
          }),
      ),
    );

    for (const verdict of verdicts) {
      expect(verdict.state).toBe("closed");
      expect(verdict.detail).toContain("HTTP");
    }
  });

  test("a closed marker on a 200 page closes the posting", async () => {
    const verdict = await checkPostingLive({
      send: htmlSender("<p>This job is no longer accepting applications.</p>"),
      url: "https://boards.greenhouse.io/exampleco/jobs/4521",
    });

    expect(verdict.state).toBe("closed");
  });

  test("a network failure is unknown, never closed", async () => {
    const verdict = await checkPostingLive({
      send: failingSender(),
      url: "https://boards.greenhouse.io/exampleco/jobs/4521",
    });

    expect(verdict.state).toBe("unknown");
  });
});

describe("§8 step 2: read the Greenhouse questions API", () => {
  test("turns the fixture payload into answerable fields", () => {
    const fields = parseGreenhouseQuestions(payload, "question");

    expect(fields.length).toBe(payload.questions.length);
    expect(fields[0]).toEqual({
      fieldId: "first_name",
      fieldName: "first_name",
      label: "First Name",
      fieldType: "text",
      required: true,
      options: [],
      position: 0,
    });

    const hearing = fields.find((field) =>
      field.label.startsWith("How did you hear"),
    );

    expect(hearing?.fieldType).toBe("select");
    expect(hearing?.options).toEqual(["Job board", "Referral", "Other"]);

    const coverLetter = fields.find((field) => field.label === "Cover Letter");

    expect(coverLetter?.fieldType).toBe("textarea");
    expect(coverLetter?.required).toBe(false);

    const certification = fields.find((field) =>
      field.label.startsWith("I certify"),
    );

    expect(certification?.fieldType).toBe("checkbox");
    expect(certification?.required).toBe(true);
  });

  test("gives duplicate field names a distinct id", () => {
    const fields = parseGreenhouseQuestions(
      {
        questions: [
          {
            label: "Website",
            required: false,
            fields: [{ name: "urls", type: "input_url", values: [] }],
          },
          {
            label: "Portfolio",
            required: false,
            fields: [{ name: "urls", type: "input_url", values: [] }],
          },
        ],
      },
      "question",
    );

    expect(fields.map((field) => field.fieldId)).toEqual([
      "urls",
      "question-1-urls",
    ]);
  });

  test("the reader fetches the tenant's questions for the posting", async () => {
    const urls: string[] = [];

    const reader = createGreenhouseQuestionsReader({
      send: async (url) => {
        const recorded = await settled(url);

        urls.push(recorded);

        return Response.json(payload);
      },
    });

    const read = await reader.read({ tenant: "exampleco", postingId: "4521" });

    expect(urls).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs/4521?questions=true",
    ]);
    expect(planOf(read).fields.length).toBe(payload.questions.length);
  });

  test("an unavailable API is reported, never treated as an empty form", async () => {
    const reader = createGreenhouseQuestionsReader({
      send: htmlSender("nope", 404),
    });

    const read = await reader.read({ tenant: "exampleco", postingId: "4521" });

    expect(read.kind).toBe("unavailable");
    expect(read.kind === "unavailable" ? read.detail : "").toContain("404");
  });
});

describe("§8 step 2: cache the parsed plan by form signature", () => {
  test("the signature changes when the form changes and not when it is read twice", async () => {
    const first = parseGreenhouseQuestions(payload, "question");
    const again = parseGreenhouseQuestions(payload, "question");

    const changed = parseGreenhouseQuestions(
      {
        questions: [
          {
            label: "First Name",
            required: true,
            fields: [{ name: "first_name", type: "input_text", values: [] }],
          },
        ],
      },
      "question",
    );

    expect(await formSignature(again)).toBe(await formSignature(first));
    expect(await formSignature(changed)).not.toBe(await formSignature(first));
  });

  test("a second read of the same form reuses the cached plan", async () => {
    let requests = 0;

    const reader = createGreenhouseQuestionsReader({
      send: async () => {
        requests += 1;

        await settled(null);

        return Response.json(payload);
      },
    });

    const store = memoryPlanCache();
    const input = { tenant: "exampleco", postingId: "4521" };

    const first = await readFormWithCache(reader, store, input);
    const second = await readFormWithCache(reader, store, input);

    expect(cachedOf(first)).toBe(false);
    expect(cachedOf(second)).toBe(true);
    expect(planOf(second).fields).toEqual(planOf(first).fields);
    expect(requests).toBe(2);
  });

  test("a cached plan that no longer matches the live form is replaced", async () => {
    const store = memoryPlanCache();
    const fields = parseGreenhouseQuestions(payload, "question");

    store.put(await formSignature(fields), {
      readPath: "greenhouse_questions_api",
      fields: fields.slice(0, 1),
    });

    const reader = createGreenhouseQuestionsReader({
      send: jsonSender(payload),
    });

    const read = await readFormWithCache(reader, store, {
      tenant: "exampleco",
      postingId: "4521",
    });

    expect(cachedOf(read)).toBe(false);
    expect(planOf(read).fields.length).toBe(fields.length);

    const stored = store.get(await formSignature(planOf(read).fields));

    expect(stored?.fields.length).toBe(fields.length);
  });
});
