import { describe, expect, test } from "bun:test";

import {
  COUNTRY_SCOPED_FACT_KEYS,
  CURRENCY_SCOPED_FACT_KEYS,
  EEO_FACT_KEYS,
  FACT_KEYS,
  factLabelFor,
  GUESS_KEYS,
  GUESS_WHITELIST,
  guessAnswer,
  guessKeyForQuestion,
  isCountryScopedFactKey,
  isCurrencyCode,
  isCurrencyScopedFactKey,
  isFactKey,
  isNeverGuessedCategory,
  isNeverGuessedQuestion,
  isTier2FactKey,
  neverGuessedCategories,
  scopedFactKey,
  TIER_1_FACT_KEYS,
  TIER_2_FACT_KEYS,
} from "@overture/shared/facts";
import type { FactValues } from "@overture/shared/facts";

const facts: FactValues = {
  legal_name: "Ada Lovelace",
  email: "ada@example.test",
  birth_year: "1990",
  how_did_you_hear: "Referral",
};

describe("§8 fact keys", () => {
  test("keeps the tiers disjoint and complete", () => {
    expect(FACT_KEYS).toEqual([...TIER_1_FACT_KEYS, ...TIER_2_FACT_KEYS]);
    expect(new Set(FACT_KEYS).size).toBe(FACT_KEYS.length);
    expect(TIER_1_FACT_KEYS.length).toBeGreaterThan(0);
    expect(TIER_2_FACT_KEYS).toContain("preferred_name");
    expect(EEO_FACT_KEYS.every((key) => TIER_2_FACT_KEYS.includes(key))).toBe(
      true,
    );
    expect(isTier2FactKey("preferred_name")).toBe(true);
    expect(isTier2FactKey("legal_name")).toBe(false);
  });

  test("keeps the optional address facts in the second tier", () => {
    const addressKeys = [
      "street_address_line1",
      "street_address_line2",
      "postal_code",
      "state_region",
    ] as const;

    for (const key of addressKeys) {
      expect(TIER_2_FACT_KEYS).toContain(key);
      expect(TIER_1_FACT_KEYS).not.toContain(key);
      expect(isTier2FactKey(key)).toBe(true);
      expect(factLabelFor(key)).not.toBeNull();
    }
  });

  test("recognises a fact key and its scopes", () => {
    expect(isFactKey("legal_name")).toBe(true);
    expect(isFactKey("favourite_colour")).toBe(false);
    expect(isCountryScopedFactKey("work_auth")).toBe(true);
    expect(isCountryScopedFactKey("email")).toBe(false);
    expect(isCurrencyScopedFactKey("salary_expectation")).toBe(true);
    expect(isCurrencyScopedFactKey("notice_period")).toBe(false);
  });

  test("labels every fact", () => {
    for (const key of FACT_KEYS) {
      expect(factLabelFor(key)).not.toBeNull();
    }

    expect(factLabelFor("not_a_fact")).toBeNull();
  });

  test("scopes only country and currency facts", () => {
    expect(scopedFactKey("salary_expectation", "eur")).toBe(
      "salary_expectation:EUR",
    );
    expect(scopedFactKey("work_auth", "de")).toBe("work_auth:DE");
    expect(scopedFactKey("email", "de")).toBe("email");
    expect(scopedFactKey("work_auth", null)).toBe("work_auth");
    expect(COUNTRY_SCOPED_FACT_KEYS).toContain("work_auth");
    expect(CURRENCY_SCOPED_FACT_KEYS).toContain("salary_expectation");
    expect(isCurrencyCode("EUR")).toBe(true);
    expect(isCurrencyCode("eur")).toBe(false);
  });
});

describe("§8 guess whitelist", () => {
  test("is exactly the three allowed questions", () => {
    expect(GUESS_KEYS).toEqual([
      "how_did_you_hear",
      "preferred_name",
      "age_18_plus",
    ]);
    expect(Object.keys(GUESS_WHITELIST)).toEqual([...GUESS_KEYS]);
  });

  test("answers How did you hear about us with Job board", () => {
    expect(guessAnswer("how_did_you_hear", facts, 2026)).toBe("Job board");
    expect(guessKeyForQuestion("How did you hear about us?")).toBe(
      "how_did_you_hear",
    );
    expect(guessKeyForQuestion("How did you learn of this role")).toBe(
      "how_did_you_hear",
    );
  });

  test("derives the preferred name from the legal name fact", () => {
    expect(guessAnswer("preferred_name", facts, 2026)).toBe("Ada");
    expect(guessKeyForQuestion("Preferred first name")).toBe("preferred_name");
    expect(guessAnswer("preferred_name", {}, 2026)).toBeNull();
    expect(
      guessAnswer("preferred_name", { legal_name: "   " }, 2026),
    ).toBeNull();
  });

  test("derives 18 or older only from the birth-year fact", () => {
    expect(guessKeyForQuestion("Are you 18 years of age or older?")).toBe(
      "age_18_plus",
    );
    expect(guessAnswer("age_18_plus", facts, 2026)).toBe("Yes");
    expect(guessAnswer("age_18_plus", { birth_year: "2015" }, 2026)).toBeNull();
    expect(guessAnswer("age_18_plus", {}, 2026)).toBeNull();
    expect(
      guessAnswer("age_18_plus", { birth_year: "nineteen" }, 2026),
    ).toBeNull();
    expect(guessAnswer("age_18_plus", { birth_year: "2099" }, 2026)).toBeNull();
  });

  test("flags a guess it cannot support instead of inventing one", () => {
    expect(guessAnswer("how_did_you_hear", {}, 2026)).toBe("Job board");
    expect(
      guessKeyForQuestion("Describe a project you are proud of"),
    ).toBeNull();
  });
});

describe("§8 never guessed", () => {
  test.each([
    "Are you authorized to work in the United States?",
    "Will you now or in the future require sponsorship?",
    "What are your salary expectations?",
    "When can you start?",
    "What is your notice period?",
    "Are you willing to relocate?",
    "Have you ever been convicted of a felony?",
    "I certify that the information above is accurate.",
    "Please confirm your mailing address.",
    "I declare the answers are true.",
    "Do you attest to the accuracy of this form?",
    "What is your gender?",
    "Are you a protected veteran?",
    "Do you have a disability?",
  ])("%s is never guessed", (question) => {
    expect(isNeverGuessedQuestion(question)).toBe(true);
    expect(guessKeyForQuestion(question)).toBeNull();
  });

  test("does not flag an ordinary question", () => {
    expect(
      isNeverGuessedQuestion("Describe your experience with TypeScript"),
    ).toBe(false);
    expect(isNeverGuessedQuestion("Link to your portfolio")).toBe(false);
    expect(neverGuessedCategories("Describe your experience")).toEqual([]);
  });

  test("matches certify, attest, confirm and declare as whole words", () => {
    expect(isNeverGuessedQuestion("confirmation of employment")).toBe(false);
    expect(isNeverGuessedQuestion("certified public accountant")).toBe(true);
    expect(isNeverGuessedQuestion("attestation")).toBe(true);
  });

  test("recognises a never-guessed category", () => {
    expect(isNeverGuessedCategory("sponsorship")).toBe(true);
    expect(isNeverGuessedCategory("hobbies")).toBe(false);
  });

  test("names the categories a question falls into", () => {
    expect(
      neverGuessedCategories("Do you need visa sponsorship and relocation?"),
    ).toContain("sponsorship");
    expect(
      neverGuessedCategories("Do you need visa sponsorship and relocation?"),
    ).toContain("relocation");
  });

  test("a guessable question that also asks for confirmation stays unguessed", () => {
    expect(
      guessKeyForQuestion("Please confirm how you heard about us"),
    ).toBeNull();
  });
});
