/**
 * Packaged smoke verification (`docs/SPEC.md` §20): the report the app writes must prove health, resources, tray
 * and window origin, and a report missing any of them must fail. These tests exercise the same functions CI runs, so
 * a weakened check fails locally before the Windows and macOS runners spend time on a build.
 */

import { describe, expect, test } from "bun:test";

import { join } from "node:path";

import {
  appBinaryCandidates,
  bundledAppBinary,
  findInstaller,
  installerDirectories,
  readSmokeReport,
  validateSmokeReport,
} from "../../scripts/packaged-smoke.ts";
import type { SmokeReport } from "../../scripts/packaged-smoke.ts";

const migrationsDirectory = import.meta.dir;

function validReport(): SmokeReport {
  return {
    ok: true,
    version: "0.1.0",
    engine: {
      port: 51_423,
      pid: 4242,
      authenticatedStatus: 200,
      unauthenticatedStatus: 401,
      uiStatus: 200,
      uiContentType: "text/html; charset=utf-8",
    },
    migrations: { dir: migrationsDirectory, exists: true, files: 2 },
    tray: true,
    window: { navigatedUrl: "http://127.0.0.1:51423" },
    appExe: "/tmp/overture",
    sidecarPath: "/tmp/overture-engine",
  };
}

describe("smoke report", () => {
  test("accepts a report that proves every requirement", () => {
    expect(validateSmokeReport(validReport(), "/tmp/report.json")).toEqual([]);
  });

  test("rejects a missing or malformed report", () => {
    expect(validateSmokeReport(null, "/tmp/report.json")).toHaveLength(1);
    expect(readSmokeReport("{")).toBeNull();
    expect(
      readSmokeReport(JSON.stringify({ ok: true }))?.engine,
    ).toBeUndefined();
  });

  test("rejects an app that reported failure", () => {
    const report = { ...validReport(), ok: false, error: "engine exited" };

    expect(validateSmokeReport(report, "/tmp/report.json")).toEqual([
      "the app reported failure: engine exited",
    ]);
  });

  test("requires the token to be enforced and the health route to answer", () => {
    const report = validReport();

    report.engine = {
      port: 0,
      pid: 2,
      authenticatedStatus: 500,
      unauthenticatedStatus: 200,
      uiStatus: 404,
      uiContentType: "application/json",
    };

    const problems = validateSmokeReport(report, "/tmp/report.json");

    expect(problems).toContain("the engine port is not ephemeral-range: 0");
    expect(problems).toContain("the authenticated health probe returned 500");
    expect(problems).toContain(
      "the unauthenticated health probe returned 200 instead of 401",
    );
    expect(problems).toContain("the UI route returned 404 instead of 200");
    expect(problems).toContain(
      "the UI route did not answer text/html: application/json",
    );
  });

  test("requires the bundled migrations path to exist on disk", () => {
    const report = validReport();

    report.migrations = {
      dir: join(migrationsDirectory, "missing"),
      exists: false,
      files: 0,
    };

    const problems = validateSmokeReport(report, "/tmp/report.json");

    expect(problems).toContain(
      `bundled migrations are missing: ${join(migrationsDirectory, "missing")}`,
    );
    expect(problems).toContain(
      `the reported migrations path does not exist: ${join(migrationsDirectory, "missing")}`,
    );
  });

  test("requires the tray and a loopback window origin", () => {
    const report = validReport();

    report.tray = false;
    report.window = { navigatedUrl: "about:blank" };

    const problems = validateSmokeReport(report, "/tmp/report.json");

    expect(problems).toContain("the tray icon was not created");
    expect(problems).toContain(
      "the window did not navigate to the engine origin",
    );
  });

  test("reports a missing engine or migrations block", () => {
    const report = validReport();

    delete report.engine;
    delete report.migrations;

    const problems = validateSmokeReport(report, "/tmp/report.json");

    expect(problems).toContain("the report has no engine block");
    expect(problems).toContain("the report has no migrations block");
  });
});

describe("built app and installer discovery", () => {
  test("looks for the Windows executable and the macOS app bundle", () => {
    const windows = appBinaryCandidates(
      "/repo",
      "win32",
      "x86_64-pc-windows-msvc",
    );

    const macos = appBinaryCandidates(
      "/repo",
      "darwin",
      "aarch64-apple-darwin",
    );

    expect(windows[0]).toBe(
      join("/repo", "shell", "src-tauri", "target", "release", "overture.exe"),
    );
    expect(macos[0]).toBe(
      join(
        "/repo",
        "shell",
        "src-tauri",
        "target",
        "release",
        "bundle",
        "macos",
        "Overture.app",
        "Contents",
        "MacOS",
        "overture",
      ),
    );
  });

  test("finds the app binary inside a mounted macOS installer", () => {
    expect(bundledAppBinary("/Volumes/Overture", "Overture")).toBe(
      join(
        "/Volumes/Overture",
        "Overture.app",
        "Contents",
        "MacOS",
        "overture",
      ),
    );
  });

  test("looks for NSIS and DMG artifacts in the release bundle", () => {
    expect(
      installerDirectories("/repo", "win32", "x86_64-pc-windows-msvc")[0],
    ).toBe(
      join(
        "/repo",
        "shell",
        "src-tauri",
        "target",
        "release",
        "bundle",
        "nsis",
      ),
    );
    expect(
      installerDirectories("/repo", "darwin", "aarch64-apple-darwin")[0],
    ).toBe(
      join("/repo", "shell", "src-tauri", "target", "release", "bundle", "dmg"),
    );
    expect(
      findInstaller("/nonexistent-overture", "win32", "x86_64-pc-windows-msvc"),
    ).toBeNull();
  });
});
