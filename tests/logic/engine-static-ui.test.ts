/**
 * The engine's built-UI surface (`docs/SPEC.md` §4.1): the Tauri webview loads `/`, its hashed assets and the SPA
 * routes from the engine origin without a bearer header, while every `/api/*` route keeps the token gate.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import {
  resolveWebDistDir,
  serveWebDist,
} from "../../engine/src/api/static.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const TOKEN = "test-token-0123456789-abcdefghijklmnopqrstuvwxyz";

const ErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

const servers: EngineServerHandle[] = [];
const harnesses: EngineHarness[] = [];
const directories: string[] = [];

function webDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "overture-web-dist-"));

  directories.push(directory);
  mkdirSync(join(directory, "assets"), { recursive: true });
  writeFileSync(
    join(directory, "index.html"),
    '<!doctype html><div id="root"></div><script src="/assets/app.js"></script>',
  );
  writeFileSync(join(directory, "assets", "app.js"), "console.log('overture')");
  writeFileSync(join(directory, "favicon.svg"), "<svg></svg>");

  return directory;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }

  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function start(webDistDir: string | null): EngineServerHandle {
  const engine = createHarness();

  harnesses.push(engine);

  const server = startEngineServer({
    applications: engine.applications,
    bus: engine.bus,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: engine.logger,
    security: { allowedOrigins: [], token: TOKEN },
    store: engine.store,
    vault: engine.vault,
    version: "0.1.0",
    webDistDir,
  });

  servers.push(server);

  return server;
}

describe("resolveWebDistDir", () => {
  test("prefers an explicit folder and finds the packaged siblings before the dev checkout", () => {
    const directory = webDirectory();

    expect(
      resolveWebDistDir({ cwd: "/nonexistent", webDistDir: directory }),
    ).toBe(directory);

    const executable = join(directory, "bin", "overture-engine");
    const packaged = join(directory, "bin", "web");

    mkdirSync(packaged, { recursive: true });
    writeFileSync(join(packaged, "index.html"), "<html></html>");

    expect(
      resolveWebDistDir({ cwd: "/nonexistent", executablePath: executable }),
    ).toBe(packaged);
    expect(
      resolveWebDistDir({
        cwd: "/nonexistent",
        executablePath: "/tmp/none/overture",
      }),
    ).toBeNull();
  });
});

describe("the built UI over the engine origin", () => {
  test("serves / and its assets without a bearer token, with the right MIME type and nosniff", async () => {
    const server = start(webDirectory());

    const root = await fetch(`${server.url}/`);

    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toContain("text/html");
    expect(root.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await root.text()).toContain('id="root"');

    const asset = await fetch(`${server.url}/assets/app.js`);

    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");

    const svg = await fetch(`${server.url}/favicon.svg`);

    expect(svg.status).toBe(200);
    expect(svg.headers.get("content-type")).toContain("image/svg+xml");
  });

  test("falls back to index.html for a client-side route, but not for a missing asset", async () => {
    const server = start(webDirectory());

    const route = await fetch(`${server.url}/onboarding/resume`);

    expect(route.status).toBe(200);
    expect(await route.text()).toContain('id="root"');

    const missing = await fetch(`${server.url}/assets/missing.js`);

    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: { code: "not_found", message: "no such asset" },
    });
  });

  test("keeps every /api route token-protected", async () => {
    const server = start(webDirectory());

    expect((await fetch(`${server.url}/api/v1/health`)).status).toBe(401);

    const health = await fetch(`${server.url}/api/v1/health`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    expect(health.status).toBe(200);
  });

  test("still refuses a foreign Host on the static surface", async () => {
    const server = start(webDirectory());

    const response = await fetch(`${server.url}/`, {
      headers: { host: "evil.example" },
    });

    expect(response.status).toBe(403);
  });

  test("answers a JSON 404 when the build has no UI", async () => {
    const server = start(null);

    const response = await fetch(`${server.url}/`);

    expect(response.status).toBe(404);
    expect(ErrorBodySchema.parse(await response.json()).error.code).toBe(
      "ui_not_bundled",
    );
  });
});

describe("path containment", () => {
  test("rejects traversal, null bytes and encoded separators outside the folder", () => {
    const directory = webDirectory();

    expect(serveWebDist(directory, "/../secret", "GET").status).toBe(400);
    expect(serveWebDist(directory, "/assets/../../secret", "GET").status).toBe(
      400,
    );
    expect(
      serveWebDist(directory, "/assets/%2e%2e/%2e%2e/secret", "GET").status,
    ).toBe(400);
    expect(serveWebDist(directory, "/a%00b", "GET").status).toBe(400);
    expect(serveWebDist(directory, "/%5c..%5csecret", "GET").status).toBe(400);
    expect(serveWebDist(directory, "/%E0%A4%A", "GET").status).toBe(400);
  });

  test("HEAD answers headers without a body", () => {
    const response = serveWebDist(webDirectory(), "/assets/app.js", "HEAD");

    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
  });
});
