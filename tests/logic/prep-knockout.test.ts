import { describe, expect, test } from "bun:test";

import { knockoutFlags } from "@overture/engine/prep/knockout";
import type { KnockoutInput } from "@overture/engine/prep/knockout";

function input(overrides: {
  description: string;
  workAuth?: string | null;
  workAuthByCountry?: ReadonlyMap<string, string>;
  sponsorship?: string | null;
  clearance?: string | null;
  licence?: string | null;
  certifications?: string | null;
  willingRelocate?: string | null;
  currentCountry?: string | null;
  workplace?: "remote" | "onsite" | "hybrid" | null;
}): KnockoutInput {
  return {
    posting: {
      title: "Senior Backend Engineer",
      description: overrides.description,
      workplace: overrides.workplace ?? "onsite",
      countryCode: "IE",
      place: "Dublin, Ireland",
    },
    profile: {
      currentCountry:
        overrides.currentCountry === undefined
          ? "Ireland"
          : overrides.currentCountry,
      workAuth: overrides.workAuth ?? null,
      workAuthByCountry: overrides.workAuthByCountry ?? new Map(),
      sponsorshipRequired: overrides.sponsorship ?? null,
      securityClearance: overrides.clearance ?? null,
      driversLicence: overrides.licence ?? null,
      certifications: overrides.certifications ?? null,
      willingRelocate: overrides.willingRelocate ?? null,
    },
  };
}

describe("§8 step 3: knockout flags, never a skip", () => {
  test("an empty posting raises no flags and has no skip outcome", () => {
    const flags = knockoutFlags(
      input({ description: "We build billing software in Go." }),
    );

    expect(flags).toEqual([]);
  });

  test("citizenship: a negative work authorization for the job's country is flagged", () => {
    const flags = knockoutFlags(
      input({
        description: "You must be legally authorized to work in Ireland.",
        workAuth: "No",
      }),
    );

    expect(flags.map((flag) => flag.kind)).toEqual(["citizenship"]);
    expect(flags[0]?.reason).toContain("Ireland");
    expect(flags[0]?.quote).toContain("authorized to work");
  });

  test("citizenship: a confirmed authorization for that country raises nothing", () => {
    const flags = knockoutFlags(
      input({
        description: "You must be legally authorized to work in Ireland.",
        workAuth: "Yes",
        workAuthByCountry: new Map([["IE", "Yes"]]),
      }),
    );

    expect(flags).toEqual([]);
  });

  test("citizenship: an unknown authorization is not a contradiction", () => {
    const flags = knockoutFlags(
      input({
        description: "You must be legally authorized to work in Ireland.",
      }),
    );

    expect(flags).toEqual([]);
  });

  test("citizenship: no visa sponsorship plus a profile that needs it is flagged", () => {
    const flags = knockoutFlags(
      input({
        description:
          "This role does not offer visa sponsorship. Candidates must have the right to work in Ireland.",
        sponsorship: "Yes",
      }),
    );

    expect(flags.map((flag) => flag.kind)).toEqual(["citizenship"]);
    expect(flags[0]?.reason.toLowerCase()).toContain("sponsorship");
  });

  test("security clearance: a required clearance the profile lacks is flagged", () => {
    const flags = knockoutFlags(
      input({
        description:
          "An active security clearance is required for this position.",
      }),
    );

    expect(flags.map((flag) => flag.kind)).toEqual(["security_clearance"]);
  });

  test("security clearance: a held clearance raises nothing", () => {
    const flags = knockoutFlags(
      input({
        description:
          "An active security clearance is required for this position.",
        clearance: "Active NATO clearance",
      }),
    );

    expect(flags).toEqual([]);
  });

  test("relocation: a role in another country raises a relocation flag", () => {
    const flags = knockoutFlags(
      input({
        description:
          "This position requires living in Ireland and working from our Dublin office.",
        currentCountry: "Canada",
      }),
    );

    expect(flags.map((flag) => flag.kind)).toEqual(["relocation"]);
    expect(flags[0]?.reason).toContain("Ireland");
  });

  test("relocation: a remote role in another country raises nothing", () => {
    const flags = knockoutFlags(
      input({
        description:
          "This position requires living in Ireland and working remotely.",
        currentCountry: "Canada",
        workplace: "remote",
      }),
    );

    expect(flags).toEqual([]);
  });

  test("licence: a required licence the profile lacks is flagged", () => {
    const flags = knockoutFlags(
      input({
        description:
          "A valid driver's licence is required to visit customer sites.",
      }),
    );

    expect(flags.map((flag) => flag.kind)).toEqual(["licence"]);
  });

  test("licence: a held licence raises nothing, and a preferred one never flags", () => {
    const held = knockoutFlags(
      input({
        description: "A valid driver's licence is required.",
        licence: "Yes",
      }),
    );

    const preferred = knockoutFlags(
      input({
        description: "A driver's licence is a nice to have for this role.",
      }),
    );

    expect(held).toEqual([]);
    expect(preferred).toEqual([]);
  });

  test("every flag names the sentence that raised it and never blocks the card", () => {
    const flags = knockoutFlags(
      input({
        description: [
          "You must be legally authorized to work in Ireland.",
          "This role does not offer visa sponsorship.",
          "An active security clearance is required.",
          "A valid driver's licence is required.",
        ].join(" "),
        workAuth: "No",
        sponsorship: "Yes",
      }),
    );

    expect(flags.map((flag) => flag.kind)).toEqual([
      "citizenship",
      "security_clearance",
      "licence",
    ]);

    for (const flag of flags) {
      expect(flag.quote.length).toBeGreaterThan(0);
      expect(flag.reason.length).toBeGreaterThan(0);
    }

    expect("eligible" in flags).toBe(false);
  });
});
