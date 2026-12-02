import { describe, expect, test } from "bun:test";

import type { AiCallRequest, AiClient } from "@overture/engine/ai/client";
import { writeDocument, writeDocuments } from "@overture/engine/prep/writing";
import type { WritingInput } from "@overture/engine/prep/writing";

const resumeText = [
  "Jordan Avery",
  "Senior Backend Engineer at Northwind Logistics since 2021.",
  "Built a payments API in Go and Postgres that handled 4 million requests a day.",
  "Led a team of four engineers.",
].join("\n");

const posting = {
  title: "Senior Backend Engineer",
  company: "Example Logistics",
  description:
    "You will own the billing platform and mentor two engineers. Go and Postgres required.",
  language: null,
};

function clientReturning(replies: readonly string[]): AiClient & {
  calls: AiCallRequest[];
} {
  const calls: AiCallRequest[] = [];
  let index = 0;

  return {
    calls,
    message: async (request) => {
      const reply = await Promise.resolve(
        replies[index] ?? replies.at(-1) ?? "",
      );

      index += 1;
      calls.push(request);

      return {
        text: reply,
        tokensIn: 10,
        tokensOut: 10,
        model: "claude-haiku-5-5",
      };
    },
    batch: async () => await Promise.resolve({ id: null, status: "ended" }),
    batchResults: async () => await Promise.resolve([]),
    pauseState: () => ({ paused: false, reason: null }),
    resume: () => undefined,
  };
}

function input(overrides: Partial<WritingInput> = {}): WritingInput {
  return {
    ai: clientReturning([
      JSON.stringify({
        sentences: [
          {
            text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
            resume_line_ids: ["L3"],
          },
          {
            text: "I led a team of four engineers.",
            resume_line_ids: ["L4"],
          },
        ],
      }),
    ]),
    request: {
      fieldId: "cover",
      label: "Cover Letter",
      kind: "cover_letter",
      required: false,
    },
    template: null,
    voice: null,
    resume: { text: resumeText },
    posting,
    employers: ["Northwind Logistics"],
    ...overrides,
  };
}

describe("§8 step 5: writing only when the form asks", () => {
  test("no request means no model call and no letter", async () => {
    const ai = clientReturning([]);

    const results = await writeDocuments({ ...input({ ai }), requests: [] });

    expect(results).toEqual([]);
    expect(ai.calls).toEqual([]);
  });

  test("a cover letter is grounded and keeps its citations", async () => {
    const outcome = await writeDocument(input());

    expect(outcome.status).toBe("written");
    expect(outcome.status === "written" ? outcome.document.body : "").toContain(
      "payments API",
    );
    expect(
      outcome.status === "written"
        ? outcome.document.citations.map((citation) => citation.resumeLineIds)
        : [],
    ).toEqual([["L3"], ["L4"]]);
  });

  test("an uncited factual sentence is deleted from the letter", async () => {
    const outcome = await writeDocument({
      ...input({
        ai: clientReturning([
          JSON.stringify({
            sentences: [
              {
                text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
                resume_line_ids: ["L3"],
              },
              {
                text: "The API handled 900 million requests a day.",
                resume_line_ids: ["L3"],
              },
            ],
          }),
        ]),
      }),
    });

    expect(outcome.status).toBe("written");
    expect(
      outcome.status === "written" ? outcome.document.body : "",
    ).not.toContain("900 million");
    expect(
      outcome.status === "written"
        ? outcome.document.citations.map((citation) => citation.sentence)
        : [],
    ).toEqual([
      "I built a payments API in Go and Postgres that handled 4 million requests a day.",
    ]);
  });

  test("a letter with no grounded sentence is not written at all", async () => {
    const outcome = await writeDocument({
      ...input({
        ai: clientReturning([
          JSON.stringify({
            sentences: [
              {
                text: "I am fluent in Rust and led a team of ninety engineers.",
                resume_line_ids: [],
              },
            ],
          }),
        ]),
      }),
    });

    expect(outcome).toMatchObject({ status: "blank", reason: "ungrounded" });
  });

  test("a letter that reads as machine-written is not written at all", async () => {
    const outcome = await writeDocument({
      ...input({
        ai: clientReturning([
          JSON.stringify({
            sentences: [
              {
                text: "I am passionate about leveraging cutting-edge synergy.",
                resume_line_ids: [],
              },
              {
                text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
                resume_line_ids: ["L3"],
              },
            ],
          }),
        ]),
      }),
    });

    expect(outcome.status).toBe("blank");
    expect(outcome.status === "blank" ? outcome.reason : "").toBe("anti_slop");
  });

  test("the model being unavailable leaves the field blank, never a letter", async () => {
    const failing: AiClient = {
      ...clientReturning([]),
      message: async () => {
        await Promise.resolve();

        throw new Error("AI unavailable");
      },
    };

    const outcome = await writeDocument({ ...input({ ai: failing }) });

    expect(outcome).toMatchObject({ status: "blank", reason: "unavailable" });
  });
});

describe("§8 step 5: the template and its 2–3 slots", () => {
  test("a template keeps its own words and fills its slots with grounded sentences", async () => {
    const ai = clientReturning([
      JSON.stringify({
        sentences: [
          {
            text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
            resume_line_ids: ["L3"],
          },
          {
            text: "I led a team of four engineers.",
            resume_line_ids: ["L4"],
          },
        ],
      }),
    ]);

    const outcome = await writeDocument({
      ...input({ ai }),
      template:
        "Dear hiring team,\n\n{{why_this_role}}\n\n{{what_i_bring}}\n\nI would welcome the chance to talk.\n\nJordan",
    });

    const body = outcome.status === "written" ? outcome.document.body : "";

    expect(body).toContain("Dear hiring team,");
    expect(body).toContain("I would welcome the chance to talk.");
    expect(body).not.toContain("{{");
    expect(body).toContain("payments API");
    expect(body).toContain("led a team of four engineers");
    expect(ai.calls[0]?.user).toContain("{{");
    expect(ai.calls[0]?.user.toLowerCase()).toContain("slot");
  });

  test("a template slot with no grounded sentence means no letter", async () => {
    const outcome = await writeDocument({
      ...input({
        template: "Dear hiring team,\n\n{{why_this_role}}\n\n{{what_i_bring}}",
        ai: clientReturning([
          JSON.stringify({
            sentences: [
              {
                text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
                resume_line_ids: ["L3"],
              },
            ],
          }),
        ]),
      }),
    });

    expect(outcome).toMatchObject({
      status: "blank",
      reason: "unfilled_template",
    });
  });

  test("a word limit on the question is honoured", async () => {
    const outcome = await writeDocument({
      ...input({
        request: {
          fieldId: "why",
          label: "Why do you want this role? (within 20 words)",
          kind: "why_us",
          required: false,
        },
      }),
    });

    expect(outcome.status).toBe("written");
    expect(
      outcome.status === "written" ? outcome.document.words : 0,
    ).toBeLessThanOrEqual(20);
  });
});

describe("§8 step 5: a required writing field asks the user", () => {
  test("a failed required letter is blank and marked required", async () => {
    const outcome = await writeDocument({
      ...input({
        request: {
          fieldId: "why",
          label: "Why do you want this role?",
          kind: "why_us",
          required: true,
        },
        ai: clientReturning([JSON.stringify({ sentences: [] })]),
      }),
    });

    expect(outcome.status).toBe("blank");
    expect(outcome.status === "blank" ? outcome.reason : "").toBe("ungrounded");
  });
});
