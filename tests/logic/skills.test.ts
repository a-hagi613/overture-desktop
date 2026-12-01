import { describe, expect, test } from "bun:test";

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const root = join(import.meta.dir, "..", "..");

const SkillEntrySchema = z.object({
  source: z.string().min(1),
  commit: z.string().regex(/^[0-9a-f]{40}$/u),
  sourceType: z.literal("github"),
  skillPath: z.string().min(1),
  computedHash: z.string().regex(/^[0-9a-f]{64}$/u),
  installMode: z.literal("copy"),
});

const SkillsLockSchema = z.object({
  version: z.literal(2),
  hashAlgorithm: z.string().min(1),
  skills: z.record(z.string(), SkillEntrySchema),
});

const lock = SkillsLockSchema.parse(
  JSON.parse(readFileSync(join(root, "skills-lock.json"), "utf8")),
);

describe("§22 vendored skills", () => {
  test("records the three skills the spec names", () => {
    expect(Object.keys(lock.skills).toSorted()).toEqual([
      "tauri-v2",
      "vercel-react-best-practices",
      "web-design-guidelines",
    ]);
  });

  test("pins a full commit and a sha256 for every skill", () => {
    for (const [name, entry] of Object.entries(lock.skills)) {
      expect(entry.commit).toHaveLength(40);
      expect(entry.computedHash).toHaveLength(64);
      expect(entry.source).toContain("/");
      expect(`${name}: ${entry.skillPath}`).toBeTruthy();
    }
  });

  test("vendors each skill's SKILL.md with the recorded hash", () => {
    for (const [name, entry] of Object.entries(lock.skills)) {
      const skillFile = join(root, ".agents", "skills", name, "SKILL.md");

      expect(existsSync(skillFile)).toBe(true);

      const hash = createHash("sha256")
        .update(readFileSync(skillFile))
        .digest("hex");

      expect(hash).toBe(entry.computedHash);
    }
  });

  test("ships the supporting files the tauri-v2 skill cites", () => {
    const references = join(
      root,
      ".agents",
      "skills",
      "tauri-v2",
      "references",
    );

    for (const file of [
      "capabilities-reference.md",
      "ipc-patterns.md",
      "plugin-reference.md",
      "updater-distribution-reference.md",
      "advanced-runtime-reference.md",
    ]) {
      expect(existsSync(join(references, file))).toBe(true);
    }
  });
});
