import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { PointerOrKeyEventSchema } from "@overture/shared/browser-driver";
import {
  isForwardableRelayFrame,
  RELAY_MAX_FRAME_BYTES,
  RelayEnvelopeSchema,
} from "@overture/shared/relay";
import type { BrowserDriver } from "@overture/shared/browser-driver";

const root = join(import.meta.dir, "..", "..");

const ManifestSchema = z.object({
  name: z.string().optional(),
  type: z.string().optional(),
  workspaces: z.array(z.string()).optional(),
  engines: z.object({ bun: z.string() }).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

const InstalledPackageSchema = z.object({ version: z.string() });

type Manifest = z.output<typeof ManifestSchema>;

function readManifest(relativePath: string): Manifest {
  const text = readFileSync(join(root, relativePath), "utf8");

  return ManifestSchema.parse(JSON.parse(text));
}

function dependency(manifest: Manifest, name: string): string | null {
  const dependencies = manifest.dependencies ?? {};
  const devDependencies = manifest.devDependencies ?? {};

  return devDependencies[name] ?? dependencies[name] ?? null;
}

function installedVersion(relativePath: string): string {
  const text = readFileSync(join(root, relativePath), "utf8");

  return InstalledPackageSchema.parse(JSON.parse(text)).version;
}

describe("§5 pinned toolchain", () => {
  test("Bun is pinned to 1.4.5", () => {
    expect(readManifest("package.json").engines?.bun).toBe("1.4.5");
  });

  test("Playwright is 1.64.1 exactly, never a range (§5: 1.65 breaks Camoufox)", () => {
    const rootManifest = readManifest("package.json");
    const engineManifest = readManifest("engine/package.json");
    const sharedManifest = readManifest("shared/package.json");

    expect(dependency(rootManifest, "playwright-core")).toBe("1.64.1");
    expect(dependency(rootManifest, "@playwright/test")).toBe("1.64.1");
    expect(dependency(engineManifest, "playwright-core")).toBe("1.64.1");
    expect(dependency(sharedManifest, "playwright-core")).toBe("1.64.1");
  });

  test("the installed packages resolve to 1.64.1", () => {
    expect(installedVersion("node_modules/playwright-core/package.json")).toBe(
      "1.64.1",
    );
    expect(installedVersion("node_modules/@playwright/test/package.json")).toBe(
      "1.64.1",
    );
  });

  test("the other pins match the spec table", () => {
    const rootManifest = readManifest("package.json");
    const sharedManifest = readManifest("shared/package.json");
    const serverManifest = readManifest("server/package.json");

    expect(dependency(sharedManifest, "zod")).toBe("^4.0.0");
    expect(dependency(sharedManifest, "drizzle-orm")).toBe("^0.45.0");
    expect(dependency(rootManifest, "drizzle-kit")).toBe("^0.31.0");
    expect(dependency(serverManifest, "hono")).toBe("^4.13.0");
  });

  test("is a Bun workspace with the four packages", () => {
    const rootManifest = readManifest("package.json");

    expect(rootManifest.workspaces).toEqual([
      "shared",
      "engine",
      "web",
      "server",
    ]);
    expect(rootManifest.type).toBe("module");
  });
});

describe("§10.3 BrowserDriver contract", () => {
  test("parses every pointer and key event the Live view sends", () => {
    const click = PointerOrKeyEventSchema.parse({
      type: "pointer",
      action: "click",
      x: 1,
      y: 2,
    });

    expect(click.type).toBe("pointer");
    expect(click.type === "pointer" ? click.button : null).toBe("left");
    expect(
      PointerOrKeyEventSchema.safeParse({
        type: "key",
        action: "press",
        key: "Tab",
      }).success,
    ).toBe(true);
    expect(
      PointerOrKeyEventSchema.safeParse({ type: "text", text: "hello" })
        .success,
    ).toBe(true);
    expect(
      PointerOrKeyEventSchema.safeParse({
        type: "scroll",
        x: 1,
        y: 2,
        deltaX: 0,
        deltaY: 240,
      }).success,
    ).toBe(true);
    expect(PointerOrKeyEventSchema.safeParse({ type: "paste" }).success).toBe(
      false,
    );
    expect(
      PointerOrKeyEventSchema.safeParse({ type: "key", action: "press" })
        .success,
    ).toBe(false);
  });

  test("the interface keeps the four operations the executor uses", () => {
    const contract = [
      "open",
      "screencast",
      "input",
      "close",
    ] as const satisfies readonly (keyof BrowserDriver)[];

    expect(contract).toHaveLength(4);
  });
});

describe("§13 relay envelope", () => {
  test("accepts one encrypted frame", () => {
    const envelope = {
      v: 1,
      relayId: "relay_1",
      id: "frame_1",
      kind: "request",
      counter: 0,
      iv: "a".repeat(16),
      ciphertext: "b".repeat(32),
    };

    expect(RelayEnvelopeSchema.safeParse(envelope).success).toBe(true);
    expect(RelayEnvelopeSchema.safeParse({ ...envelope, v: 2 }).success).toBe(
      false,
    );
    expect(
      RelayEnvelopeSchema.safeParse({ ...envelope, kind: "plaintext" }).success,
    ).toBe(false);
    expect(
      RelayEnvelopeSchema.safeParse({ ...envelope, counter: -1 }).success,
    ).toBe(false);
  });

  test("forwards a small frame and refuses one over the size limit", () => {
    const small = {
      v: 1,
      relayId: "relay_1",
      id: "frame_1",
      kind: "request",
      counter: 3,
      iv: "a".repeat(16),
      ciphertext: "b".repeat(64),
    } as const;

    expect(isForwardableRelayFrame({ ...small, kind: "request" })).toBe(true);
    expect(
      isForwardableRelayFrame({
        ...small,
        kind: "request",
        ciphertext: "b".repeat(RELAY_MAX_FRAME_BYTES * 2),
      }),
    ).toBe(false);
  });
});
