import { describe, expect, test } from "bun:test";

import {
  parseStartupConfig,
  StartupConfigSchema,
} from "../../engine/src/config.ts";

describe("§4.1 shell → engine handshake", () => {
  test("parses the port, token, key and database path from stdin", () => {
    const config = parseStartupConfig(
      JSON.stringify({
        apiToken: "a".repeat(32),
        dbKey: "k".repeat(44),
        dbPath: "/home/ada/.local/share/overture/engine.db",
        port: 41_789,
        shellOrigins: ["http://127.0.0.1:5173"],
        version: "0.1.0",
      }),
    );

    expect(config.port).toBe(41_789);
    expect(config.apiToken).toHaveLength(32);
    expect(config.shellOrigins).toEqual(["http://127.0.0.1:5173"]);
  });

  test("defaults to an ephemeral port and refuses a malformed handshake", () => {
    const config = StartupConfigSchema.parse({
      apiToken: "a".repeat(32),
      dbKey: "k".repeat(44),
      dbPath: "/tmp/engine.db",
    });

    expect(config.port).toBe(0);

    expect(() => parseStartupConfig("{}")).toThrow();
    expect(() => parseStartupConfig("not json")).toThrow();
  });
});
