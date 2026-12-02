import { describe, expect, test } from "bun:test";

import { firstNameOf, initialsOf } from "./identity.ts";

describe("identity: the same initials and first name Overture's shell prints", () => {
  test("initialsOf takes the first letter of the first two words, uppercased", () => {
    expect(initialsOf("Jamie Doe")).toBe("JD");
    expect(initialsOf("  jamie   doe  ")).toBe("JD");
    expect(initialsOf("jamie")).toBe("J");
    expect(initialsOf("")).toBe("");
  });

  test("firstNameOf keeps the first word and never blanks a single-word name", () => {
    expect(firstNameOf("Jamie Doe")).toBe("Jamie");
    expect(firstNameOf("  Jamie   Doe ")).toBe("Jamie");
    expect(firstNameOf("Jamie")).toBe("Jamie");
    expect(firstNameOf("")).toBe("");
  });
});
