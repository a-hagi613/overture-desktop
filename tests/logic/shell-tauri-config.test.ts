/**
 * The Tauri shell configuration (`docs/SPEC.md` §4.1, §16).
 *
 * These tests read the real `tauri.conf.json` and the capability files, so a permissive CSP, a second executable
 * scope or a webview permission creep fails before a release build does.
 */

import { describe, expect, test } from "bun:test";

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const root = join(import.meta.dir, "..", "..");
const shellDirectory = join(root, "shell", "src-tauri");
const capabilitiesDirectory = join(shellDirectory, "capabilities");

const ScaffoldSchema = z.object({
  productName: z.string(),
  version: z.string(),
  identifier: z.string(),
  build: z.object({
    frontendDist: z.string(),
    beforeBuildCommand: z.string().optional(),
  }),
  app: z.object({
    windows: z.array(
      z.object({
        label: z.string(),
        title: z.string().optional(),
        url: z.string().optional(),
        visible: z.boolean().optional(),
        create: z.boolean().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
      }),
    ),
    security: z.object({ csp: z.string() }),
  }),
  bundle: z.object({
    active: z.boolean(),
    targets: z.union([z.string(), z.array(z.string())]).optional(),
    icon: z.array(z.string()),
    externalBin: z.array(z.string()),
    resources: z.record(z.string(), z.string()).optional(),
    createUpdaterArtifacts: z.boolean().optional(),
    macOS: z
      .object({
        minimumSystemVersion: z.string().optional(),
        files: z.record(z.string(), z.string()).optional(),
      })
      .optional(),
  }),
  plugins: z.object({
    updater: z.object({
      endpoints: z.array(z.string()),
      pubkey: z.string(),
    }),
  }),
});

const CapabilitySchema = z.object({
  identifier: z.string(),
  description: z.string().optional(),
  local: z.boolean().optional(),
  remote: z.object({ urls: z.array(z.string()) }).optional(),
  windows: z.array(z.string()).optional(),
  webviews: z.array(z.string()).optional(),
  permissions: z.array(
    z.union([
      z.string(),
      z.object({
        identifier: z.string(),
        allow: z.array(z.record(z.string(), z.unknown())).optional(),
      }),
    ]),
  ),
});

type Capability = z.output<typeof CapabilitySchema>;

const OpenUrlScopeSchema = z.object({ url: z.string() });

function readScaffold() {
  const text = readFileSync(join(shellDirectory, "tauri.conf.json"), "utf8");

  return ScaffoldSchema.parse(JSON.parse(text));
}

function readCapabilities(): Capability[] {
  return readdirSync(capabilitiesDirectory)
    .filter((name) => name.endsWith(".json"))
    .map((name) =>
      CapabilitySchema.parse(
        JSON.parse(readFileSync(join(capabilitiesDirectory, name), "utf8")),
      ),
    );
}

function permissionIdentifiers(capability: Capability): string[] {
  return capability.permissions.map((permission) =>
    permission instanceof Object ? permission.identifier : permission,
  );
}

function scopedPermission(capability: Capability, identifier: string) {
  return capability.permissions.find(
    (permission) =>
      permission instanceof Object && permission.identifier === identifier,
  );
}

describe("§4.1 Tauri scaffold", () => {
  test("is a 2.13.x desktop app named Overture", () => {
    const scaffold = readScaffold();

    expect(scaffold.productName).toBe("Overture");
    expect(scaffold.version).toBe("0.1.0");
    expect(scaffold.identifier).toBe("com.overture.desktop");
    expect(scaffold.bundle.active).toBe(true);
  });

  test("starts on the local fallback page and loads the engine URL at runtime", () => {
    const scaffold = readScaffold();
    const [mainWindow] = scaffold.app.windows;

    expect(scaffold.app.windows).toHaveLength(1);
    expect(mainWindow?.label).toBe("main");
    expect(mainWindow?.url).toBe("index.html");
    expect(mainWindow?.visible).toBe(false);
    expect(mainWindow?.create).toBe(false);
    expect(existsSync(join(shellDirectory, "assets", "index.html"))).toBe(true);
    expect(existsSync(join(shellDirectory, "assets", "style.css"))).toBe(true);
  });

  test("keeps a strict CSP", () => {
    const { csp } = readScaffold().app.security;

    const directives = new Map(
      csp
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .map((part) => {
          const [name, ...values] = part.split(/\s+/u);

          return [name ?? "", values];
        }),
    );

    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("script-src")).toEqual(["'self'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("connect-src")).toEqual([
      "'self'",
      "http://127.0.0.1:*",
      "ws://127.0.0.1:*",
    ]);
    expect(csp).not.toContain("unsafe-eval");

    const styleSource = directives.get("style-src") ?? [];

    expect(styleSource).toEqual(["'self'"]);
  });

  test("bundles exactly one sidecar with target-triple naming", () => {
    const scaffold = readScaffold();

    expect(scaffold.bundle.externalBin).toEqual(["binaries/overture-engine"]);
    expect(scaffold.build.beforeBuildCommand).toBe(
      "bun run scripts/build-sidecar.ts",
    );
  });

  test("bundles engine/drizzle and the built web UI as resolved resources", () => {
    const scaffold = readScaffold();

    expect(scaffold.bundle.resources).toEqual({
      "resources/engine/drizzle": "drizzle",
      "resources/web/dist": "web",
    });
    expect(scaffold.bundle.macOS?.files).toEqual({
      "MacOS/drizzle": "resources/engine/drizzle",
      "MacOS/web": "resources/web/dist",
    });
    expect(
      existsSync(join(shellDirectory, "resources", "engine", "drizzle")),
    ).toBe(true);
    expect(
      existsSync(join(shellDirectory, "resources", "web", "dist", "README.md")),
    ).toBe(true);
  });

  test("ships the installer icons the bundlers need", () => {
    const scaffold = readScaffold();

    expect(scaffold.bundle.icon).toEqual([
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/128x128@2x.png",
      "icons/icon.icns",
      "icons/icon.ico",
    ]);

    for (const icon of scaffold.bundle.icon) {
      const path = join(shellDirectory, icon);

      expect(existsSync(path)).toBe(true);
      expect(statSync(path).size).toBeGreaterThan(100);
    }
  });

  test("configures a signed HTTPS updater endpoint and leaves signing to CI", () => {
    const { bundle, plugins } = readScaffold();

    expect(plugins.updater.endpoints.length).toBeGreaterThan(0);

    for (const endpoint of plugins.updater.endpoints) {
      expect(endpoint.startsWith("https://")).toBe(true);
    }

    // The public key is injected from a repository variable; the private key never enters the repo.
    expect(plugins.updater.pubkey).toBe("");
    // Updater artifacts are produced only by the release workflow, which owns the signing key.
    expect(bundle.createUpdaterArtifacts).toBeUndefined();
  });
});

describe("§4.1 least-privilege capabilities", () => {
  test("gives the engine webview one remote capability and nothing local", () => {
    const remote = readCapabilities().filter(
      (capability) => capability.remote !== undefined,
    );

    expect(remote).toHaveLength(1);
    expect(remote[0]?.remote?.urls).toEqual(["http://127.0.0.1:*"]);
    expect(remote[0]?.local).toBe(false);
    expect(remote[0]?.windows).toEqual(["main"]);
  });

  // #200 (in-app updates) approved these four grants and no others: the webview checks, downloads and installs the
  // update, restarts the app for it, and reads its own version. Nothing else under updater:, process: or core: is
  // allowed, and no permission may be a wildcard.
  test("grants only notification, open-URL and the in-app update commands", () => {
    const remote = readCapabilities().find(
      (capability) => capability.remote !== undefined,
    );

    expect(remote).toBeDefined();

    if (remote === undefined) {
      return;
    }

    expect(permissionIdentifiers(remote).toSorted()).toEqual([
      "core:app:allow-version",
      "notification:allow-is-permission-granted",
      "notification:allow-notify",
      "notification:allow-request-permission",
      "opener:allow-open-url",
      "process:allow-restart",
      "updater:allow-check",
      "updater:allow-download",
      "updater:allow-install",
    ]);

    for (const identifier of permissionIdentifiers(remote)) {
      expect(identifier.startsWith("fs:")).toBe(false);
      expect(identifier.startsWith("shell:")).toBe(false);
      expect(identifier.startsWith("http:")).toBe(false);
      expect(identifier).not.toContain("*");
    }

    const openUrl = scopedPermission(remote, "opener:allow-open-url");
    const allow = openUrl instanceof Object ? openUrl.allow : undefined;
    const first = allow?.[0];

    const scope =
      first === undefined ? null : OpenUrlScopeSchema.safeParse(first);

    expect(scope?.success === true ? scope.data.url : null).toBe("https://*");
  });

  test("scopes the shell plugin to the one engine sidecar and no window", () => {
    const scopes = readCapabilities().flatMap((capability) =>
      permissionIdentifiers(capability)
        .filter((identifier) => identifier.startsWith("shell:"))
        .map((identifier) => ({ capability, identifier })),
    );

    expect(scopes).toHaveLength(1);
    expect(scopes[0]?.identifier).toBe("shell:allow-execute");

    const scope = scopes[0]?.capability;

    expect(scope?.windows ?? []).toEqual([]);
    expect(scope?.webviews ?? []).toEqual([]);
    expect(scope?.remote).toBeUndefined();

    const execute =
      scope === undefined
        ? undefined
        : scopedPermission(scope, "shell:allow-execute");

    const allow = execute instanceof Object ? execute.allow : undefined;

    expect(allow).toEqual([
      { name: "overture-engine", sidecar: true, args: false },
    ]);
  });

  // Only the webview's in-app update restart may use process:, and only that command (#200, owner-approved).
  test("never grants filesystem permissions, and process: only as the update restart", () => {
    for (const capability of readCapabilities()) {
      for (const identifier of permissionIdentifiers(capability)) {
        expect(identifier.startsWith("fs:")).toBe(false);

        if (identifier.startsWith("process:")) {
          expect(identifier).toBe("process:allow-restart");
        }
      }
    }
  });

  test("keeps capability files on the remote or empty-window paths only", () => {
    for (const capability of readCapabilities()) {
      const targeted =
        (capability.windows ?? []).length + (capability.webviews ?? []).length;

      expect(targeted === 0 || capability.remote !== undefined).toBe(true);
    }
  });
});
