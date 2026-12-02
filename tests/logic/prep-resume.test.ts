import { describe, expect, test } from "bun:test";

import { join } from "node:path";

import {
  extractResumeText,
  MAX_RESUME_BYTES,
  readResume,
} from "@overture/engine/prep/resume";
import type { AiCallRequest, AiClient } from "@overture/engine/ai/client";
import { FACT_KEYS } from "@overture/shared/facts";

const root = join(import.meta.dir, "..", "..");
const pdfPath = join(root, "fixtures/documents/prep-sample-resume.pdf");

const extracted = {
  legalName: "Jordan Avery",
  email: "jordan.avery@example.test",
  phone: "+1 555 0100",
  city: "Ottawa",
  country: "Canada",
  workPermit: "Canadian citizen",
  currentEmployer: "Invented Systems Ltd",
  currentTitle: "Senior Backend Engineer",
  yearsOfExperience: 8,
  highestDegree: "B.Sc. Computer Science",
  languages: [{ language: "English", level: "fluent" }],
  linkedInUrl: "example.test/in/jordan-avery",
  githubOrPortfolioUrls: ["https://example.test/github/jordan-avery"],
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

describe("§7.0 step 2: read the resume PDF", () => {
  test("extracts the text and page count of the fixture PDF", async () => {
    const bytes = new Uint8Array(await Bun.file(pdfPath).arrayBuffer());

    const read = await extractResumeText(bytes);

    expect(read.kind).toBe("text");
    expect(read.kind === "text" ? read.pages : 0).toBe(1);
    expect(read.kind === "text" ? read.text : "").toContain("JORDAN AVERY");
    expect(read.kind === "text" ? read.text : "").toContain(
      "Northwind Logistics",
    );
  });

  test("an unreadable file is reported, never guessed at", async () => {
    const read = await extractResumeText(new Uint8Array([1, 2, 3, 4]));

    expect(read.kind).toBe("unreadable");
  });

  test("an oversized file is refused before parsing", async () => {
    const read = await extractResumeText(new Uint8Array(MAX_RESUME_BYTES + 1));

    expect(read.kind).toBe("unreadable");
  });
});

describe("§7.0 step 2: extract grounded facts and resume lines", () => {
  test("keeps only values the resume states", async () => {
    const read = await extractResumeText(
      new Uint8Array(await Bun.file(pdfPath).arrayBuffer()),
    );

    if (read.kind !== "text") {
      throw new Error("the fixture PDF must be readable");
    }

    const client = clientReturning([JSON.stringify(extracted)]);

    const result = await readResume({
      ai: client,
      text: read.text,
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
    });

    expect(result.status).toBe("extracted");

    const values = new Map(result.facts.map((fact) => [fact.key, fact.value]));

    expect(values.get("legal_name")).toBe("Jordan Avery");
    expect(values.get("email")).toBe("jordan.avery@example.test");
    expect(values.get("phone")).toBe("+1 555 0100");
    expect(values.get("current_city")).toBe("Ottawa");
    expect(values.get("current_country")).toBe("Canada");
    expect(values.get("current_job_title")).toBe("Senior Backend Engineer");
    expect(values.get("degree_highest")).toBe("B.Sc. Computer Science");
    expect(values.get("linkedin_url")).toBe(
      "https://example.test/in/jordan-avery",
    );
    expect(values.get("github_url")).toBe(
      "https://example.test/github/jordan-avery",
    );

    // Not in the resume, so dropped however confident the reply sounds.
    expect(values.has("current_employer")).toBe(false);
    expect(values.has("work_auth")).toBe(false);
    expect(values.has("years_total")).toBe(false);
    expect(values.has("languages")).toBe(false);

    for (const fact of result.facts) {
      expect(FACT_KEYS.some((key) => key === fact.key)).toBe(true);
      expect(fact.source).toBe("resume");
    }
  });

  test("keeps the address facts the resume states plainly", async () => {
    const text = [
      "JORDAN AVERY",
      "123 Sample Street, Suite 400",
      "Ottawa, ON K1A 0B1",
      "Canada",
    ].join("\n");

    const result = await readResume({
      ai: clientReturning([
        JSON.stringify({
          ...extracted,
          addressLine1: "123 Sample Street",
          addressLine2: "Suite 400",
          postalCode: "K1A 0B1",
          stateRegion: "ON",
        }),
      ]),
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
      text,
    });

    const values = new Map(result.facts.map((fact) => [fact.key, fact.value]));

    expect(values.get("street_address_line1")).toBe("123 Sample Street");
    expect(values.get("street_address_line2")).toBe("Suite 400");
    expect(values.get("postal_code")).toBe("K1A 0B1");
    expect(values.get("state_region")).toBe("ON");
  });

  test("drops an address fact the resume does not spell out", async () => {
    const result = await readResume({
      ai: clientReturning([
        JSON.stringify({
          ...extracted,
          addressLine1: "99 Invented Road",
          addressLine2: "Suite 1",
          postalCode: "K1A 0B1",
          stateRegion: "ON",
        }),
      ]),
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
      text: "JORDAN AVERY\nWorked on payments in Ottawa, Canada.",
    });

    const values = new Map(result.facts.map((fact) => [fact.key, fact.value]));

    expect(values.has("street_address_line1")).toBe(false);
    expect(values.has("street_address_line2")).toBe(false);
    expect(values.has("postal_code")).toBe(false);
    expect(values.has("state_region")).toBe(false);
  });

  test("a short region is only kept when the resume writes it as that token", async () => {
    const result = await readResume({
      ai: clientReturning([
        JSON.stringify({ ...extracted, stateRegion: "ON" }),
      ]),
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
      text: "JORDAN AVERY\nBuilt a payments system based on Go and Postgres.",
    });

    const values = new Map(result.facts.map((fact) => [fact.key, fact.value]));

    expect(values.has("state_region")).toBe(false);
  });

  test("numbers the resume lines a cover letter can cite", async () => {
    const read = await extractResumeText(
      new Uint8Array(await Bun.file(pdfPath).arrayBuffer()),
    );

    if (read.kind !== "text") {
      throw new Error("the fixture PDF must be readable");
    }

    const result = await readResume({
      ai: clientReturning([JSON.stringify(extracted)]),
      text: read.text,
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
    });

    expect(result.lines[0]).toEqual({ id: "L1", text: "JORDAN AVERY" });
    expect(
      result.lines.some((line) =>
        line.text.startsWith("Built a payments API in Go and Postgres"),
      ),
    ).toBe(true);
  });

  test("the sign-in identity fills an email the resume leaves out", async () => {
    const read = await extractResumeText(
      new Uint8Array(await Bun.file(pdfPath).arrayBuffer()),
    );

    if (read.kind !== "text") {
      throw new Error("the fixture PDF must be readable");
    }

    const result = await readResume({
      ai: clientReturning([JSON.stringify({ ...extracted, email: null })]),
      text: read.text,
      identity: { name: "Jordan Avery", email: "signin@example.test" },
    });

    const values = new Map(result.facts.map((fact) => [fact.key, fact.value]));

    expect(values.get("email")).toBe("signin@example.test");
  });

  test("empty resume text asks the model nothing", async () => {
    const client = clientReturning([JSON.stringify(extracted)]);

    const result = await readResume({
      ai: client,
      text: "   ",
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
    });

    expect(result.status).toBe("empty");
    expect(client.calls).toEqual([]);
    expect(result.facts.map((fact) => fact.key).toSorted()).toEqual([
      "email",
      "legal_name",
    ]);
  });

  test("an unavailable model leaves the facts empty rather than invented", async () => {
    const client = clientReturning([]);

    const failing: AiClient = {
      ...client,
      message: async () => {
        await Promise.resolve();

        throw new Error("AI unavailable");
      },
    };

    const result = await readResume({
      ai: failing,
      text: "Jordan Avery\nBuilt a payments API in Go.",
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
    });

    expect(result.status).toBe("unavailable");
    expect(result.facts.map((fact) => fact.key).toSorted()).toEqual([
      "email",
      "legal_name",
    ]);
  });

  test("two replies that are not JSON are rejected", async () => {
    const result = await readResume({
      ai: clientReturning(["sorry, I could not read that"]),
      text: "Jordan Avery\nBuilt a payments API in Go.",
      identity: { name: "Jordan Avery", email: "jordan.avery@example.test" },
    });

    expect(result.status).toBe("rejected");
    expect(result.facts.map((fact) => fact.key).toSorted()).toEqual([
      "email",
      "legal_name",
    ]);
  });
});
