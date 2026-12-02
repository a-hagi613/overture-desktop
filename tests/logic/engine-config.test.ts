import { describe, expect, test } from "bun:test";

import {
  FREEHIRE_DEFAULT_BASE_URL,
  freehireBaseUrlFromEnvironment,
  parseStartupConfig,
  StartupConfigSchema,
} from "../../engine/src/config.ts";

describe("§4.1 shell → engine handshake", () => {
  test("parses the port, token, key, database path and account server from stdin", () => {
    const config = parseStartupConfig(
      JSON.stringify({
        apiToken: "a".repeat(32),
        dbKey: "k".repeat(44),
        dbPath: "/home/ada/.local/share/overture/engine.db",
        port: 41_789,
        serverOrigin: "https://overture-next.example.workers.dev",
        shellOrigins: ["http://127.0.0.1:5173"],
        version: "0.1.0",
      }),
    );

    expect(config.port).toBe(41_789);
    expect(config.apiToken).toHaveLength(32);
    expect(config.serverOrigin).toBe(
      "https://overture-next.example.workers.dev",
    );
    expect(config.shellOrigins).toEqual(["http://127.0.0.1:5173"]);
  });

  test("defaults recovery mode off and reads it when the shell lost the key", () => {
    expect(
      StartupConfigSchema.parse({
        apiToken: "a".repeat(32),
        dbKey: "k".repeat(44),
        dbPath: "/tmp/engine.db",
      }).recoveryMode,
    ).toBe(false);

    expect(
      parseStartupConfig(
        JSON.stringify({
          apiToken: "a".repeat(32),
          dbKey: "k".repeat(44),
          dbPath: "/tmp/engine.db",
          recoveryMode: true,
        }),
      ).recoveryMode,
    ).toBe(true);
  });

  test("defaults to an ephemeral port and refuses a malformed handshake", () => {
    const config = StartupConfigSchema.parse({
      apiToken: "a".repeat(32),
      dbKey: "k".repeat(44),
      dbPath: "/tmp/engine.db",
    });

    expect(config.port).toBe(0);
    expect(config.serverOrigin).toBe("http://127.0.0.1:8787");
    // A handshake that omits the flag is a development build, so real ATS hosts stay refused (§2 rule 8).
    expect(config.packaged).toBe(false);

    expect(() => parseStartupConfig("{}")).toThrow();
    expect(() => parseStartupConfig("not json")).toThrow();
  });

  test("accepts the shell's packaged flag for a release build", () => {
    const config = StartupConfigSchema.parse({
      apiToken: "a".repeat(32),
      dbKey: "k".repeat(44),
      dbPath: "/tmp/engine.db",
      packaged: true,
    });

    expect(config.packaged).toBe(true);
  });
});

describe("§7.1 the FreeHire origin", () => {
  test("is the real service for every normal run", () => {
    expect(freehireBaseUrlFromEnvironment({})).toBe(FREEHIRE_DEFAULT_BASE_URL);
    expect(
      freehireBaseUrlFromEnvironment({
        OVERTURE_FREEHIRE_BASE_URL: "http://127.0.0.1:9000",
      }),
    ).toBe(FREEHIRE_DEFAULT_BASE_URL);
  });

  test("points at a loopback fixture only when the end-to-end switch is on", () => {
    expect(
      freehireBaseUrlFromEnvironment({
        OVERTURE_E2E_FIXTURE_SERVICES: "1",
        OVERTURE_FREEHIRE_BASE_URL: "http://127.0.0.1:9000/",
      }),
    ).toBe("http://127.0.0.1:9000");
  });

  test("refuses a fixture origin that is not loopback", () => {
    expect(
      freehireBaseUrlFromEnvironment({
        OVERTURE_E2E_FIXTURE_SERVICES: "1",
        OVERTURE_FREEHIRE_BASE_URL: "https://evil.example",
      }),
    ).toBe(FREEHIRE_DEFAULT_BASE_URL);
  });

  test("refuses a malformed fixture origin", () => {
    expect(
      freehireBaseUrlFromEnvironment({
        OVERTURE_E2E_FIXTURE_SERVICES: "1",
        OVERTURE_FREEHIRE_BASE_URL: "not a url",
      }),
    ).toBe(FREEHIRE_DEFAULT_BASE_URL);
  });
});
