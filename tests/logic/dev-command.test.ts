import { describe, expect, test } from "bun:test";

import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  devEngineConfigFrom,
  injectDevEngineConfig,
} from "../../web/dev-config.ts";
import {
  devHandshake,
  readOrCreateDevKey,
  resolveDevPaths,
} from "../../scripts/dev-config.ts";

const KEY_BYTES = 32;

/**
 * A deterministic byte source, so a key test never depends on the clock or entropy.
 * @param value The byte to repeat.
 * @returns A generator that fills the requested length.
 */
function bytesOf(value: number): (length: number) => Uint8Array {
  return (length) => new Uint8Array(length).fill(value);
}

describe("the dev data directory", () => {
  test("lives outside the repository and keeps the database beside its key", () => {
    const paths = resolveDevPaths("/home/person", undefined);

    expect(paths.directory).toBe("/home/person/.overture-dev");
    expect(paths.dbPath).toBe("/home/person/.overture-dev/overture.sqlite");
    expect(paths.keyPath).toBe("/home/person/.overture-dev/db-key");
  });

  test("honours OVERTURE_DEV_DATA_DIR", () => {
    expect(resolveDevPaths("/home/person", "/tmp/overture-dev").directory).toBe(
      "/tmp/overture-dev",
    );
  });
});

describe("the dev database key", () => {
  test("creates one 32-byte base64 key with owner-only permissions and reuses it", () => {
    const directory = mkdtempSync(join(tmpdir(), "overture-dev-key-"));

    try {
      const keyPath = join(directory, "db-key");
      const first = readOrCreateDevKey(keyPath, bytesOf(7));

      expect(Buffer.from(first, "base64")).toHaveLength(KEY_BYTES);
      expect(statSync(keyPath).mode % 0o1000).toBe(0o600);
      expect(readOrCreateDevKey(keyPath, bytesOf(9))).toBe(first);
      expect(readFileSync(keyPath, "utf8")).toBe(first);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });
});

describe("the dev engine handshake", () => {
  test("binds an ephemeral loopback port and names the UI origin and server origin", () => {
    const handshake = devHandshake({
      apiToken: "t".repeat(32),
      dbKey: "a2V5",
      dbPath: "/tmp/overture.sqlite",
      serverOrigin: "http://127.0.0.1:8787",
      uiOrigin: "http://127.0.0.1:5173",
      version: "0.1.0",
    });

    expect(handshake).toEqual({
      apiToken: "t".repeat(32),
      dbKey: "a2V5",
      dbPath: "/tmp/overture.sqlite",
      port: 0,
      serverOrigin: "http://127.0.0.1:8787",
      shellOrigins: ["http://127.0.0.1:5173"],
      version: "0.1.0",
    });
  });
});

describe("the Vite dev config injection", () => {
  test("reads the engine URL and token from the environment and defaults the server origin", () => {
    expect(
      devEngineConfigFrom({
        OVERTURE_DEV_ENGINE_TOKEN: "token",
        OVERTURE_DEV_ENGINE_URL: "http://127.0.0.1:5000",
      }),
    ).toEqual({
      engineBaseUrl: "http://127.0.0.1:5000",
      engineToken: "token",
      serverOrigin: "http://127.0.0.1:8787",
    });
  });

  test("returns null without both the engine URL and token", () => {
    expect(devEngineConfigFrom({})).toBeNull();
    expect(
      devEngineConfigFrom({ OVERTURE_DEV_ENGINE_URL: "http://127.0.0.1:5000" }),
    ).toBeNull();
  });

  test("injects the config before the head closes, and leaves a build untouched", () => {
    const html =
      "<!doctype html><html><head><title>x</title></head><body></body></html>";

    const injected = injectDevEngineConfig(html, {
      OVERTURE_DEV_ENGINE_TOKEN: "token",
      OVERTURE_DEV_ENGINE_URL: "http://127.0.0.1:5000",
    });

    expect(injected).toContain("globalThis.overture =");
    expect(injected).toContain('"engineToken":"token"');
    expect(injected.indexOf("globalThis.overture")).toBeLessThan(
      injected.indexOf("</head>"),
    );
    expect(injectDevEngineConfig(html, {})).toBe(html);
  });
});
