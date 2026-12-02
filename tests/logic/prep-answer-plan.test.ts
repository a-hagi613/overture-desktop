import { describe, expect, test } from "bun:test";

import {
  answerPlan,
  createAiQuestionMapper,
  createFactSource,
  QUESTION_MAPPING_SYSTEM_PROMPT,
} from "@overture/engine/prep/answer-plan";
import type { AiCallRequest, AiClient } from "@overture/engine/ai/client";
import { memoryQuestionBank } from "@overture/engine/prep/question-bank";
import type {
  AnswerPlanInput,
  QuestionMapper,
} from "@overture/engine/prep/answer-plan";
import type { QuestionMapping } from "@overture/engine/prep/mapping.ts";
import type { FormField } from "@overture/engine/prep/form.ts";

const facts = {
  legal_name: "Jordan Avery",
  email: "jordan.avery@example.test",
  phone: "+1 555 0100",
  current_city: "Ottawa",
  current_country: "Canada",
  current_job_title: "Senior Backend Engineer",
  current_employer: "Northwind Logistics",
  work_auth: "No",
  notice_period: "6 weeks",
  birth_year: "1990",
  how_did_you_hear: "Referral",
  linkedin_url: "https://example.test/in/jordan-avery",
};

function field(overrides: Partial<FormField>): FormField {
  return {
    fieldId: "field",
    fieldName: "field",
    label: "Field",
    fieldType: "text",
    required: false,
    options: [],
    position: 0,
    ...overrides,
  };
}

function yesNo(id: string, label: string, required = true): FormField {
  return field({
    fieldId: id,
    fieldName: id,
    label,
    fieldType: "select",
    required,
    options: ["Yes", "No"],
  });
}

function planInput(
  fields: FormField[],
  overrides: Partial<AnswerPlanInput> = {},
): AnswerPlanInput {
  return {
    fields,
    facts: createFactSource({ values: facts }),
    bank: memoryQuestionBank(),
    mapper: null,
    job: { countryCode: "CA", currency: null },
    currentYear: 2026,
    guesses: {
      age_18_plus: true,
      how_did_you_hear: true,
      preferred_name: true,
    },
    ...overrides,
  };
}

function mapperReturning(
  mapping: QuestionMapping | null,
): QuestionMapper & { calls: string[][] } {
  const calls: string[][] = [];

  return {
    calls,
    map: async (questions) => {
      const labels = await Promise.resolve(
        questions.map((question) => question.label),
      );

      calls.push(labels);

      const result = new Map<string, QuestionMapping>();

      if (mapping !== null) {
        for (const question of questions) {
          result.set(question.fieldId, mapping);
        }
      }

      return result;
    },
  };
}

function askingAi(reply: (request: AiCallRequest) => string) {
  const calls: AiCallRequest[] = [];
  let batchCalls = 0;

  const ai: AiClient = {
    message: async (request) => {
      const recorded = await Promise.resolve(request);

      calls.push(recorded);

      return {
        text: reply(recorded),
        tokensIn: 10,
        tokensOut: 10,
        model: "claude-haiku-5-5",
      };
    },
    batch: async () => {
      await Promise.resolve();

      batchCalls += 1;

      throw new Error("the immediate path must never batch");
    },
    batchResults: async () => await Promise.resolve([]),
    pauseState: () => ({ paused: false, reason: null }),
    resume: () => undefined,
  };

  return { ai, calls, batchCalls: () => batchCalls };
}

describe("§8 step 4: mapping is one immediate call per job", () => {
  const questions = [
    { fieldId: "a", label: "First question we do not know", options: [] },
    {
      fieldId: "b",
      label: "Pick the team you would join",
      options: ["Billing", "Logistics"],
    },
  ] as const;

  test("every new question is mapped from one synchronous call", async () => {
    const { ai, calls, batchCalls } = askingAi(() =>
      JSON.stringify([
        { id: "a", kind: "fact", fact_key: "legal_name" },
        { id: "b", kind: "open_text", fact_key: "" },
      ]),
    );

    const mapper = createAiQuestionMapper(ai);
    const mapped = await mapper.map([...questions]);

    expect(calls.length).toBe(1);
    expect(calls[0]?.purpose).toBe("prep_question");
    expect(calls[0]?.maxTokens).toBe(400);
    expect(calls[0]?.user).toContain("First question we do not know");
    expect(calls[0]?.user).toContain("Billing");
    expect(batchCalls()).toBe(0);
    expect(mapped.get("a")).toEqual({ kind: "fact", factKey: "legal_name" });
    expect(mapped.get("b")).toEqual({ kind: "open_text", factKey: null });
  });

  test("zero questions makes zero calls", async () => {
    const { ai, calls } = askingAi(() => "[]");

    const mapped = await createAiQuestionMapper(ai).map([]);

    expect(mapped.size).toBe(0);
    expect(calls.length).toBe(0);
  });

  test("a malformed reply leaves every question unknown and defers the plan", async () => {
    const { ai, calls } = askingAi(() => "I cannot answer that.");

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "mystery",
            fieldName: "mystery",
            label: "Which internal tool would you improve first?",
            required: true,
            fieldType: "textarea",
          }),
        ],
        { mapper: createAiQuestionMapper(ai) },
      ),
    );

    expect(calls.length).toBe(1);
    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.kind).toBe("unknown");
    expect(plan.fields[0]?.blocked).toBe("unknown_required");
    expect(plan.fields[0]?.flagged).toBe(true);
    expect(plan.deferred).toBe(true);
  });

  test("an invalid or missing entry stays unknown while a valid one maps", async () => {
    const { ai } = askingAi(() =>
      JSON.stringify([
        { id: "a", kind: "fact", fact_key: "legal_name" },
        { id: "b", kind: "not_a_kind", fact_key: "" },
        { id: "ghost", kind: "fact", fact_key: "legal_name" },
      ]),
    );

    const mapper = createAiQuestionMapper(ai);
    const mapped = await mapper.map([...questions]);

    expect(mapped.get("a")).toEqual({ kind: "fact", factKey: "legal_name" });
    expect(mapped.has("b")).toBe(false);
    expect(mapped.has("ghost")).toBe(false);
  });

  test("an unavailable model maps nothing and never throws", async () => {
    const { ai } = askingAi(() => {
      throw new Error("429");
    });

    const mapped = await createAiQuestionMapper(ai).map([questions[0]]);

    expect(mapped.size).toBe(0);
  });

  test("an entry naming an unknown fact key becomes unknown, never a guess", async () => {
    const { ai } = askingAi(() =>
      JSON.stringify([{ id: "a", kind: "fact", fact_key: "not_a_fact" }]),
    );

    const mapped = await createAiQuestionMapper(ai).map([questions[0]]);

    expect(mapped.get("a")).toEqual({ kind: "unknown", factKey: null });
  });
});

describe("§8 step 4: deterministic rules answer identity questions", () => {
  test("first name, last name and email come from the saved facts", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "first_name",
          fieldName: "first_name",
          label: "First Name",
          required: true,
        }),
        field({
          fieldId: "last_name",
          fieldName: "last_name",
          label: "Last Name",
          required: true,
        }),
        field({
          fieldId: "email",
          fieldName: "email",
          label: "Email",
          required: true,
          fieldType: "email",
        }),
      ]),
    );

    expect(plan.fields.map((planned) => planned.value)).toEqual([
      "Jordan",
      "Avery",
      "jordan.avery@example.test",
    ]);
    expect(plan.fields.map((planned) => planned.source)).toEqual([
      "fact",
      "fact",
      "fact",
    ]);
    expect(plan.approvable).toBe(true);
  });

  test("a fact that does not match an option is left empty, never invented", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "notice",
          fieldName: "notice",
          label: "What is your notice period?",
          fieldType: "select",
          required: true,
          options: ["Immediately", "2 weeks", "1 month"],
        }),
      ]),
    );

    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.blocked).toBe("option_mismatch");
    expect(plan.fields[0]?.flagged).toBe(true);
    expect(plan.approvable).toBe(false);
  });

  test("a yes/no question is answered from a yes/no fact", async () => {
    const plan = await answerPlan(
      planInput([
        yesNo("auth", "Are you legally authorized to work in Canada?"),
      ]),
    );

    expect(plan.fields[0]?.value).toBe("No");
    expect(plan.fields[0]?.source).toBe("fact");
  });

  test("a country-scoped fact is read for the job's country", async () => {
    const plan = await answerPlan(
      planInput(
        [yesNo("auth", "Are you legally authorized to work in Canada?")],
        {
          facts: createFactSource({
            values: { ...facts, work_auth: undefined },
            scoped: new Map([["work_auth:CA", "Yes"]]),
          }),
        },
      ),
    );

    expect(plan.fields[0]?.value).toBe("Yes");
  });
});

describe("§8 step 4: catalog, bank and one mapping call", () => {
  test("the catalog answers a question the rules do not know", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "referrer",
          fieldName: "referrer",
          label: "If a colleague referred you, please give their name",
        }),
      ]),
    );

    expect(plan.fields[0]?.kind).toBe("skip");
    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.mapper).toBe("catalog");
  });

  test("the question bank answers before the model is asked", async () => {
    const bank = memoryQuestionBank();

    bank.remember("What is your favourite testing framework, and why?", {
      kind: "fact",
      factKey: "current_job_title",
    });

    const mapper = mapperReturning({ kind: "unknown", factKey: null });

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "framework",
            fieldName: "framework",
            label: "What is your favourite testing framework, and why?",
            required: true,
            fieldType: "textarea",
          }),
        ],
        { bank, mapper },
      ),
    );

    expect(plan.fields[0]?.value).toBe("Senior Backend Engineer");
    expect(plan.fields[0]?.mapper).toBe("bank");
    expect(mapper.calls).toEqual([]);
  });

  test("all new questions go through one mapping call", async () => {
    const mapper = mapperReturning({ kind: "unknown", factKey: null });

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "a",
            fieldName: "a",
            label: "First question we do not know",
          }),
          field({
            fieldId: "b",
            fieldName: "b",
            label: "Second question we do not know",
          }),
        ],
        { mapper },
      ),
    );

    expect(mapper.calls.length).toBe(1);
    expect(mapper.calls[0]?.length).toBe(2);
    expect(plan.fields.map((planned) => planned.kind)).toEqual([
      "unknown",
      "unknown",
    ]);
  });

  test("the mapping reply never chooses a value", async () => {
    const bank = memoryQuestionBank();

    const mapper: QuestionMapper = {
      map: async () => {
        await Promise.resolve();

        const answer: QuestionMapping & { value?: string } = {
          kind: "fact",
          factKey: "legal_name",
          value: "Jane Invented",
        };

        return new Map([["button", answer]]);
      },
    };

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "button",
            fieldName: "question_99",
            label: "Which internal tool would you replace first?",
          }),
        ],
        { bank, mapper },
      ),
    );

    expect(plan.fields[0]?.value).toBe("Jordan Avery");
    expect(plan.fields[0]?.value).not.toContain("Jane");
    expect(plan.fields[0]?.source).toBe("fact");
    expect(
      bank.lookup("Which internal tool would you replace first?")?.factKey,
    ).toBe("legal_name");
  });

  test("the mapping prompt asks for a kind and a fact key only", () => {
    expect(QUESTION_MAPPING_SYSTEM_PROMPT).toContain("never choose");
    expect(QUESTION_MAPPING_SYSTEM_PROMPT).toContain("fact key");
  });

  test("an unvalidated fact key from the model becomes unknown", async () => {
    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "odd",
            fieldName: "odd",
            label: "Odd new question",
          }),
        ],
        { mapper: mapperReturning({ kind: "fact", factKey: "not_a_fact" }) },
      ),
    );

    expect(plan.fields[0]?.kind).toBe("unknown");
    expect(plan.fields[0]?.factKey).toBeNull();
  });

  test("AI unavailable leaves new questions unanswered and defers the plan", async () => {
    const mapper: QuestionMapper = {
      map: async () => {
        await Promise.resolve();

        throw new Error("429");
      },
    };

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "unknown",
            fieldName: "unknown",
            label: "A brand new required question",
            required: true,
          }),
        ],
        { mapper },
      ),
    );

    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.kind).toBe("unknown");
    expect(plan.fields[0]?.flagged).toBe(true);
    expect(plan.deferred).toBe(true);
    expect(plan.approvable).toBe(false);
  });
});

describe("§8 step 4: the guess whitelist", () => {
  test("all three guesses answer when the settings allow them", async () => {
    const withoutHeard = createFactSource({
      values: { ...facts, how_did_you_hear: undefined },
    });

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "heard",
            fieldName: "heard",
            label: "How did you hear about us?",
            fieldType: "select",
            options: ["Job board", "Referral", "Other"],
          }),
          field({
            fieldId: "preferred",
            fieldName: "preferred",
            label: "What is your preferred name?",
          }),
          yesNo("age", "Are you 18 years of age or older?"),
        ],
        { facts: withoutHeard },
      ),
    );

    expect(plan.fields.map((planned) => planned.value)).toEqual([
      "Job board",
      "Jordan",
      "Yes",
    ]);
    expect(plan.fields.map((planned) => planned.source)).toEqual([
      "guess",
      "guess",
      "guess",
    ]);
    expect(plan.fields.map((planned) => planned.flagged)).toEqual([
      true,
      true,
      true,
    ]);
  });

  test("the 18-or-older guess needs the birth year and an actual adult", async () => {
    const underage = await answerPlan(
      planInput([yesNo("age", "Are you 18 years of age or older?")], {
        facts: createFactSource({ values: { ...facts, birth_year: "2015" } }),
      }),
    );

    const unknown = await answerPlan(
      planInput([yesNo("age", "Are you 18 years of age or older?")], {
        facts: createFactSource({
          values: { ...facts, birth_year: undefined },
        }),
      }),
    );

    expect(underage.fields[0]?.value).toBeNull();
    expect(underage.fields[0]?.source).toBeNull();
    expect(unknown.fields[0]?.value).toBeNull();
  });

  test("a disabled setting leaves the guess undone", async () => {
    const withoutHeard = createFactSource({
      values: { ...facts, how_did_you_hear: undefined },
    });

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "heard",
            fieldName: "heard",
            label: "How did you hear about us?",
            fieldType: "select",
            options: ["Job board", "Referral"],
          }),
          field({
            fieldId: "preferred",
            fieldName: "preferred",
            label: "What is your preferred name?",
          }),
        ],
        {
          facts: withoutHeard,
          guesses: {
            age_18_plus: false,
            how_did_you_hear: false,
            preferred_name: false,
          },
        },
      ),
    );

    expect(plan.fields.map((planned) => planned.value)).toEqual([null, null]);
    expect(plan.fields.map((planned) => planned.source)).toEqual([null, null]);
  });

  test("a guess that the form has no matching option for is left blank", async () => {
    const withoutHeard = createFactSource({
      values: { ...facts, how_did_you_hear: undefined },
    });

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "heard",
            fieldName: "heard",
            label: "How did you hear about us?",
            fieldType: "select",
            options: ["LinkedIn", "Referral", "Other"],
          }),
        ],
        { facts: withoutHeard },
      ),
    );

    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.source).toBeNull();
  });

  test("a saved fact beats the guess and is not flagged", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "heard",
          fieldName: "heard",
          label: "How did you hear about us?",
          fieldType: "select",
          options: ["Job board", "Referral"],
        }),
      ]),
    );

    expect(plan.fields[0]?.value).toBe("Referral");
    expect(plan.fields[0]?.source).toBe("fact");
    expect(plan.fields[0]?.flagged).toBe(false);
  });
});

describe("§8 step 4: what is never guessed", () => {
  const neverGuessed = [
    "Are you legally authorized to work in Canada?",
    "Do you require visa sponsorship?",
    "What are your salary expectations?",
    "When can you start?",
    "How much notice do you need to give?",
    "Are you willing to relocate?",
    "Have you ever been convicted of a felony?",
    "What is your gender?",
    "Do you have a disability?",
    "I confirm the information above is true.",
    "I attest that I meet the residency requirement.",
  ];

  test("every never-guessed question stays empty and is flagged when required", async () => {
    const plan = await answerPlan(
      planInput(
        neverGuessed.map((label, index) =>
          field({
            fieldId: `q${String(index)}`,
            fieldName: `q${String(index)}`,
            label,
            required: true,
            fieldType: "text",
          }),
        ),
        { facts: createFactSource({ values: { legal_name: "Jordan Avery" } }) },
      ),
    );

    for (const planned of plan.fields) {
      expect(planned.value).toBeNull();
      expect(planned.flagged).toBe(true);
    }

    expect(plan.approvable).toBe(false);
  });

  test("a whitelisted-looking question that names sponsorship is still refused", async () => {
    const withoutHeard = createFactSource({
      values: { ...facts, how_did_you_hear: undefined },
    });

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "heard",
            fieldName: "heard",
            label:
              "How did you hear about our visa sponsorship programme for this role?",
            fieldType: "select",
            options: ["Job board", "Referral"],
          }),
        ],
        { facts: withoutHeard },
      ),
    );

    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.source).toBeNull();
  });

  test("a standard privacy acknowledgement is answered, an accuracy attestation is not", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "privacy",
          fieldName: "privacy",
          label: "I acknowledge the candidate privacy notice.",
          fieldType: "checkbox",
          required: true,
          options: ["I acknowledge"],
        }),
        field({
          fieldId: "truth",
          fieldName: "truth",
          label: "I certify that the information provided is accurate.",
          fieldType: "checkbox",
          required: true,
          options: ["I certify"],
        }),
      ]),
    );

    expect(plan.fields[0]?.value).toBe("I acknowledge");
    expect(plan.fields[0]?.source).toBe("fact");
    expect(plan.fields[1]?.value).toBeNull();
    expect(plan.fields[1]?.blocked).toBe("never_guessed");
  });
});

describe("§8 step 4: unknown fields and the card", () => {
  test("an unknown required field builds the card, empty and highlighted", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "name",
          fieldName: "name",
          label: "First Name",
          required: true,
        }),
        field({
          fieldId: "mystery",
          fieldName: "mystery",
          label: "Which internal tool would you improve first?",
          required: true,
          fieldType: "textarea",
        }),
        field({
          fieldId: "optional",
          fieldName: "optional",
          label: "Anything else?",
        }),
      ]),
    );

    expect(plan.fields.length).toBe(3);
    expect(plan.fields[1]?.value).toBeNull();
    expect(plan.fields[1]?.flagged).toBe(true);
    expect(plan.fields[1]?.blocked).toBe("unknown_required");
    expect(plan.fields[2]?.value).toBeNull();
    expect(plan.fields[2]?.flagged).toBe(false);
    expect(plan.approvable).toBe(false);
  });

  test("writing fields are collected instead of answered", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "cover",
          fieldName: "cover",
          label: "Cover Letter",
          fieldType: "textarea",
        }),
        field({
          fieldId: "why",
          fieldName: "why",
          label: "What interests you about this role?",
          fieldType: "textarea",
        }),
      ]),
    );

    expect(plan.needsWriting.map((request) => request.kind)).toEqual([
      "cover_letter",
      "why_us",
    ]);
    expect(plan.fields.map((planned) => planned.value)).toEqual([null, null]);
  });

  test("a checkbox or file field is never turned into a letter", async () => {
    const mapper = mapperReturning({ kind: "open_text", factKey: null });

    const plan = await answerPlan(
      planInput(
        [
          field({
            fieldId: "choice",
            fieldName: "choice",
            label: "Pick the team you would join",
            fieldType: "select",
            required: true,
            options: ["Billing", "Logistics"],
          }),
          field({
            fieldId: "letter_file",
            fieldName: "letter_file",
            label: "Cover letter upload",
            fieldType: "file",
          }),
        ],
        { mapper },
      ),
    );

    expect(plan.needsWriting).toEqual([]);
    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.blocked).toBe("unknown_required");
    expect(plan.fields[1]?.value).toBeNull();
  });

  test("a consent with one negative option is not ticked for the user", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "opt_out",
          fieldName: "opt_out",
          label: "I acknowledge the data processing notice",
          fieldType: "checkbox",
          required: true,
          options: ["I do not acknowledge"],
        }),
      ]),
    );

    expect(plan.fields[0]?.value).toBeNull();
    expect(plan.fields[0]?.blocked).toBe("option_mismatch");
  });

  test("a required open-text field keeps the card unapprovable while writing runs", async () => {
    const plan = await answerPlan(
      planInput([
        field({
          fieldId: "why",
          fieldName: "why",
          label: "Why do you want to work here?",
          fieldType: "textarea",
          required: true,
        }),
      ]),
    );

    expect(plan.needsWriting.length).toBe(1);
    expect(plan.approvable).toBe(false);
  });
});
