/**
 * The shell ↔ engine sidecar contract (`docs/SPEC.md` §4.1, §5).
 *
 * The shell writes one JSON handshake to the sidecar's stdin and closes it, then waits for the engine's
 * `engine.ready` line and the authenticated health route. These tests pin that wire format, the target-triple
 * binary naming and the packaged migrations lookup against `engine/src/config.ts`.
 */

import { describe, expect, test } from "bun:test";

import {
  BUILTIN_TARGET_TRIPLES,
  buildLaunchPayload,
  bunTargetFor,
  DESKTOP_SETTINGS_DEFAULTS,
  encodeLaunchPayload,
  ENGINE_READY_EVENT,
  findMigrationsDirectory,
  formatToken,
  HEALTH_PATH,
  healthRequest,
  healthUrl,
  hostTriple,
  migrationsCandidates,
  parseDesktopSettings,
  parseLaunchPayload,
  parseReadyLine,
  parseStatusLine,
  sidecarBinaryRelativePath,
  sidecarFileName,
  SIDECAR_NAME,
} from "../../scripts/sidecar-contract.ts";

import {
  SIDECAR_EXTERNALS,
  sidecarCompileArgs,
} from "../../scripts/build-sidecar.ts";

const TOKEN = "a".repeat(64);
const DB_KEY = Buffer.alloc(32, 7).toString("base64");

describe("target-triple sidecar naming", () => {
  test("covers the four OS targets the spec builds", () => {
    expect([...BUILTIN_TARGET_TRIPLES].map((entry) => entry.tauri)).toEqual([
      "x86_64-pc-windows-msvc",
      "aarch64-apple-darwin",
      "x86_64-apple-darwin",
      "x86_64-unknown-linux-gnu",
    ]);
  });

  test("names the externalBin file with the exact target triple", () => {
    expect(SIDECAR_NAME).toBe("overture-engine");
    expect(sidecarFileName("x86_64-pc-windows-msvc")).toBe(
      "overture-engine-x86_64-pc-windows-msvc.exe",
    );
    expect(sidecarFileName("aarch64-apple-darwin")).toBe(
      "overture-engine-aarch64-apple-darwin",
    );
    expect(sidecarBinaryRelativePath("x86_64-unknown-linux-gnu")).toBe(
      "shell/src-tauri/binaries/overture-engine-x86_64-unknown-linux-gnu",
    );
  });

  test("maps each Tauri triple to a Bun compile target", () => {
    expect(bunTargetFor("x86_64-pc-windows-msvc")).toBe("bun-windows-x64");
    expect(bunTargetFor("aarch64-apple-darwin")).toBe("bun-darwin-arm64");
    expect(bunTargetFor("x86_64-apple-darwin")).toBe("bun-darwin-x64");
    expect(bunTargetFor("x86_64-unknown-linux-gnu")).toBe("bun-linux-x64");
    expect(() => bunTargetFor("wasm32-unknown-unknown")).toThrow();
  });

  test("derives the host triple from the running platform", () => {
    expect(hostTriple("win32", "x64")).toBe("x86_64-pc-windows-msvc");
    expect(hostTriple("darwin", "arm64")).toBe("aarch64-apple-darwin");
    expect(hostTriple("darwin", "x64")).toBe("x86_64-apple-darwin");
    expect(hostTriple("linux", "x64")).toBe("x86_64-unknown-linux-gnu");
    expect(() => hostTriple("aix", "ppc64")).toThrow();
  });
});

describe("stdin launch payload", () => {
  test("matches the engine's startup schema", () => {
    const payload = buildLaunchPayload(
      TOKEN,
      DB_KEY,
      "/tmp/overture.sqlite",
      4242,
    );

    expect(payload).toEqual({
      apiToken: TOKEN,
      dbKey: DB_KEY,
      dbPath: "/tmp/overture.sqlite",
      parentPid: 4242,
      port: 0,
      version: "0.1.0",
    });

    const line = encodeLaunchPayload(payload);

    expect(line.includes("\n")).toBe(false);
    expect(parseLaunchPayload(line)).toEqual(payload);
  });

  test("accepts an explicit port and version", () => {
    const payload = buildLaunchPayload(
      TOKEN,
      DB_KEY,
      "/tmp/db",
      1,
      51_423,
      "1.2.3",
    );

    expect(payload.port).toBe(51_423);
    expect(payload.version).toBe("1.2.3");
  });

  test("rejects a weak token, a malformed key and an impossible pid", () => {
    expect(() => buildLaunchPayload("short", DB_KEY, "/tmp/db", 1)).toThrow();
    expect(() =>
      buildLaunchPayload(TOKEN, "not-base64", "/tmp/db", 1),
    ).toThrow();
    expect(() => buildLaunchPayload(TOKEN, DB_KEY, "/tmp/db", 0)).toThrow();
    expect(() => buildLaunchPayload(TOKEN, DB_KEY, "", 1)).toThrow();
  });

  test("refuses unknown fields and malformed JSON", () => {
    const payload = buildLaunchPayload(TOKEN, DB_KEY, "/tmp/db", 1);

    expect(
      parseLaunchPayload(JSON.stringify({ ...payload, extra: true })),
    ).toBeNull();
    expect(parseLaunchPayload("not json")).toBeNull();
  });

  test("formats random bytes as lowercase hex", () => {
    expect(formatToken(new Uint8Array([0, 15, 255]))).toBe("000fff");
    expect(formatToken(new Uint8Array(32))).toHaveLength(64);
  });
});

describe("ready handshake and health probe", () => {
  test("parses the engine.ready line the real engine prints", () => {
    expect(ENGINE_READY_EVENT).toBe("engine.ready");

    const ready = parseReadyLine(
      JSON.stringify({
        event: "engine.ready",
        port: 51_423,
        url: "http://127.0.0.1:51423",
      }),
    );

    expect(ready?.port).toBe(51_423);
    expect(ready?.url).toBe("http://127.0.0.1:51423");
    expect(
      parseReadyLine(
        JSON.stringify({
          event: "ready",
          port: 51_423,
          url: "http://127.0.0.1:51423",
        }),
      ),
    ).toBeNull();
    expect(
      parseReadyLine('{"event":"engine.ready","port":0,"url":"x"}'),
    ).toBeNull();
    expect(
      parseReadyLine('{"event":"engine.ready","port":70000,"url":"x"}'),
    ).toBeNull();
    expect(parseReadyLine("a log line")).toBeNull();
  });

  test("builds a loopback health request that keeps the token in the header", () => {
    expect(HEALTH_PATH).toBe("/api/v1/health");
    expect(healthUrl(51_423)).toBe("http://127.0.0.1:51423/api/v1/health");

    const request = healthRequest(51_423, TOKEN);

    expect(request.startsWith(`GET ${HEALTH_PATH} HTTP/1.1\r\n`)).toBe(true);
    expect(request).toContain("Host: 127.0.0.1:51423\r\n");
    expect(request).toContain(`Authorization: Bearer ${TOKEN}\r\n`);
    expect(request).toContain("Connection: close\r\n");
    expect(request).not.toContain(`?${TOKEN}`);
  });

  test("reads the status code from a response head", () => {
    expect(parseStatusLine("HTTP/1.1 200 OK\r\n")).toBe(200);
    expect(parseStatusLine("HTTP/1.1 401 Unauthorized\r\n")).toBe(401);
    expect(parseStatusLine("garbage")).toBeNull();
  });
});

describe("packaged migrations lookup", () => {
  test("looks next to the executable and in the macOS bundle resources", () => {
    expect(
      migrationsCandidates("/opt/overture/overture-engine", "linux"),
    ).toEqual(["/opt/overture/drizzle", "/opt/overture/resources/drizzle"]);
    expect(
      migrationsCandidates(
        "/Applications/Overture.app/Contents/MacOS/overture-engine",
        "darwin",
      ),
    ).toEqual([
      "/Applications/Overture.app/Contents/MacOS/drizzle",
      "/Applications/Overture.app/Contents/MacOS/resources/drizzle",
      "/Applications/Overture.app/Contents/Resources/drizzle",
    ]);
  });

  test("returns the first candidate that exists", () => {
    const found = findMigrationsDirectory(
      "/opt/overture/overture-engine",
      "linux",
      (candidate) => candidate === "/opt/overture/resources/drizzle",
    );

    expect(found).toBe("/opt/overture/resources/drizzle");
    expect(
      findMigrationsDirectory(
        "/opt/overture/overture-engine",
        "linux",
        () => false,
      ),
    ).toBeNull();
  });
});

describe("sidecar compile arguments", () => {
  test("keeps the browser packages out of the compiled bundle", () => {
    const args = sidecarCompileArgs({
      entryPoint: "engine/src/index.ts",
      output: "shell/src-tauri/binaries/overture-engine-aarch64-apple-darwin",
      triple: "aarch64-apple-darwin",
    });

    // `chromium-bidi` is an optional `playwright-core` dependency that is not installed, so it must be resolved at
    // runtime rather than bundled; only the WebDriver-BiDi path, which Camoufox never takes, would import it.
    expect(SIDECAR_EXTERNALS).toEqual(["chromium-bidi"]);

    for (const name of SIDECAR_EXTERNALS) {
      const index = args.indexOf(name);

      expect(index).toBeGreaterThan(0);
      expect(args[index - 1]).toBe("--external");
    }

    expect(args).toContain("--compile");
    expect(args).toContain("bun-darwin-arm64");
    expect(args.at(-1)).toBe("engine/src/index.ts");
  });
});

describe("desktop settings shared with the engine", () => {
  test("defaults keep-awake on and autostart off", () => {
    expect(DESKTOP_SETTINGS_DEFAULTS).toEqual({
      keepAwake: true,
      startAtLogin: false,
    });
    expect(parseDesktopSettings(null)).toEqual(DESKTOP_SETTINGS_DEFAULTS);
    expect(parseDesktopSettings("{")).toEqual(DESKTOP_SETTINGS_DEFAULTS);
  });

  test("accepts the two shell settings and ignores unrelated keys", () => {
    expect(
      parseDesktopSettings(
        JSON.stringify({ keepAwake: false, startAtLogin: true, theme: "dark" }),
      ),
    ).toEqual({ keepAwake: false, startAtLogin: true });
  });
});
