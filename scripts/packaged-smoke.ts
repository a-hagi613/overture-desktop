/**
 * The packaged smoke test (`docs/SPEC.md` §20): run the app the installer produced and prove the shell's contract.
 *
 * The app is launched with `--smoke-report=<path>`; the Rust shell spawns its bundled sidecar, waits for the health
 * route with the bearer token, checks the bundled migrations and tray, then writes the report and exits. This script
 * verifies that report, that the installer artifact exists, and that no sidecar process survived the exit.
 */

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { z } from "zod";

import { hostTriple } from "./sidecar-contract.ts";

/** How long the packaged app may take to start, probe and exit. */
const SMOKE_TIMEOUT_MS = 180_000;

/** How long the sidecar has to disappear after the shell exits. */
const SIDECAR_EXIT_TIMEOUT_MS = 15_000;

const SmokeReportSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  version: z.string().optional(),
  engine: z
    .object({
      port: z.number().int(),
      pid: z.number().int(),
      authenticatedStatus: z.number().int(),
      unauthenticatedStatus: z.number().int(),
      /** The unauthenticated `GET /`, proving the bundled UI is served. */
      uiStatus: z.number().int(),
      uiContentType: z.string(),
    })
    .optional(),
  migrations: z
    .object({
      dir: z.string(),
      exists: z.boolean(),
      files: z.number().int(),
    })
    .optional(),
  tray: z.boolean().optional(),
  window: z.object({ navigatedUrl: z.string() }).optional(),
  appExe: z.string().optional(),
  sidecarPath: z.string().optional(),
});

/** A decoded smoke report. */
export type SmokeReport = z.output<typeof SmokeReportSchema>;

/**
 * The app binary inside a mounted macOS installer volume.
 * @param mountPoint The mounted DMG volume.
 * @param productName The product name of the `.app` bundle.
 * @returns The executable path inside `Contents/MacOS`.
 */
export function bundledAppBinary(
  mountPoint: string,
  productName: string,
): string {
  return join(
    mountPoint,
    `${productName}.app`,
    "Contents",
    "MacOS",
    "overture",
  );
}

interface MountedInstaller {
  readonly app: string;
  readonly mountPoint: string;
  readonly detach: () => void;
}

/**
 * The candidate paths a built app binary can occupy for one host.
 * @param root Repository root.
 * @param platform The host platform.
 * @param triple The Tauri target triple.
 * @returns Candidate app binary paths in probe order.
 */
export function appBinaryCandidates(
  root: string,
  platform: NodeJS.Platform,
  triple: string,
): string[] {
  const target = join(root, "shell", "src-tauri", "target");
  const release = join(target, "release");
  const tripleRelease = join(target, triple, "release");

  if (platform === "darwin") {
    return [
      join(
        release,
        "bundle",
        "macos",
        "Overture.app",
        "Contents",
        "MacOS",
        "overture",
      ),
      join(release, "overture"),
      join(
        tripleRelease,
        "bundle",
        "macos",
        "Overture.app",
        "Contents",
        "MacOS",
        "overture",
      ),
      join(tripleRelease, "overture"),
    ];
  }

  const executable = platform === "win32" ? "overture.exe" : "overture";

  // The devbox boots a debug build (`docs/SPEC.md` §20, §22): it carries the `dev-mcp` bridge, which a release build
  // refuses. Release paths stay first so a real bundle is always preferred over a debug build.
  const debug =
    platform === "linux"
      ? [
          join(target, "debug", executable),
          join(target, triple, "debug", executable),
        ]
      : [];

  return [join(release, executable), join(tripleRelease, executable), ...debug];
}

/**
 * Whether the smoke test must find an installer artifact on this platform.
 *
 * Windows and macOS ship installers, so their contract starts with the artifact (`docs/SPEC.md` §20). Linux is the
 * devbox testing target only: the app is a debug build with its sidecar and resources beside it, so an installer
 * is not required and a bundle is only checked when one was built. Every other platform keeps the strict default.
 *
 * @param platform The host platform.
 * @returns True when a missing installer fails the smoke test.
 */
export function installerIsRequired(platform: NodeJS.Platform): boolean {
  return platform !== "linux";
}

/**
 * The package directories the smoke test probes for an installer artifact.
 * @param root Repository root.
 * @param platform The host platform.
 * @param triple The Tauri target triple.
 * @returns Candidate bundle directories in probe order.
 */
export function installerDirectories(
  root: string,
  platform: NodeJS.Platform,
  triple: string,
): string[] {
  const target = join(root, "shell", "src-tauri", "target");

  const releases = [
    join(target, "release", "bundle"),
    join(target, triple, "release", "bundle"),
  ];

  if (platform === "win32") {
    return releases.map((release) => join(release, "nsis"));
  }

  if (platform === "darwin") {
    return releases.map((release) => join(release, "dmg"));
  }

  // Linux bundles are devbox artifacts only; probe every format Tauri can emit so a `--bundles all` build is found.
  return releases.flatMap((release) =>
    ["deb", "rpm", "appimage"].map((format) => join(release, format)),
  );
}

function firstFile(
  directory: string,
  matches: (name: string) => boolean,
): string | null {
  if (!existsSync(directory)) {
    return null;
  }

  for (const name of readdirSync(directory)) {
    if (matches(name)) {
      return join(directory, name);
    }
  }

  return null;
}

/**
 * Finds the NSIS, DMG or Linux package artifact the build produced.
 * @param root Repository root.
 * @param platform The host platform.
 * @param triple The Tauri target triple.
 * @returns The installer path, or null when the bundle did not produce one.
 */
export function findInstaller(
  root: string,
  platform: NodeJS.Platform,
  triple: string,
): string | null {
  const matches = (name: string): boolean => {
    if (platform === "win32") {
      return name.endsWith(".exe") && name.includes("setup");
    }

    if (platform === "darwin") {
      return name.endsWith(".dmg");
    }

    return (
      name.endsWith(".deb") ||
      name.endsWith(".rpm") ||
      name.endsWith(".AppImage")
    );
  };

  for (const directory of installerDirectories(root, platform, triple)) {
    const installer = firstFile(directory, matches);

    if (installer !== null) {
      return installer;
    }
  }

  return null;
}

/**
 * Parses a smoke report file.
 * @param text The report JSON.
 * @returns The decoded report, or null when it is not the contract.
 */
export function readSmokeReport(text: string): SmokeReport | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const result = SmokeReportSchema.safeParse(parsed);

  return result.success ? result.data : null;
}

/**
 * Lists everything the report must prove, as one message per problem.
 * @param report The decoded report, or null.
 * @param reportPath Where the app was asked to write it, for the error message.
 * @returns One message per missing proof; empty means the report is clean.
 */
export function validateSmokeReport(
  report: SmokeReport | null,
  reportPath: string,
): string[] {
  if (report === null) {
    return [`the app wrote no valid smoke report at ${reportPath}`];
  }

  const problems: string[] = [];

  if (!report.ok) {
    problems.push(`the app reported failure: ${report.error ?? "no reason"}`);
  }

  if (report.engine === undefined) {
    problems.push("the report has no engine block");
  } else {
    if (report.engine.port < 1 || report.engine.port > 65_535) {
      problems.push(
        `the engine port is not ephemeral-range: ${String(report.engine.port)}`,
      );
    }

    if (report.engine.authenticatedStatus !== 200) {
      problems.push(
        `the authenticated health probe returned ${String(report.engine.authenticatedStatus)}`,
      );
    }

    if (report.engine.unauthenticatedStatus !== 401) {
      problems.push(
        `the unauthenticated health probe returned ${String(report.engine.unauthenticatedStatus)} instead of 401`,
      );
    }

    if (report.engine.uiStatus !== 200) {
      problems.push(
        `the UI route returned ${String(report.engine.uiStatus)} instead of 200`,
      );
    }

    if (!report.engine.uiContentType.toLowerCase().includes("text/html")) {
      problems.push(
        `the UI route did not answer text/html: ${report.engine.uiContentType}`,
      );
    }
  }

  if (report.migrations === undefined) {
    problems.push("the report has no migrations block");
  } else {
    if (!report.migrations.exists) {
      problems.push(`bundled migrations are missing: ${report.migrations.dir}`);
    }

    if (!existsSync(report.migrations.dir)) {
      problems.push(
        `the reported migrations path does not exist: ${report.migrations.dir}`,
      );
    }
  }

  if (report.tray !== true) {
    problems.push("the tray icon was not created");
  }

  if (
    report.window === undefined ||
    !report.window.navigatedUrl.startsWith("http://127.0.0.1:")
  ) {
    problems.push("the window did not navigate to the engine origin");
  }

  return problems;
}

function detachVolume(mountPoint: string): void {
  Bun.spawnSync({
    cmd: ["hdiutil", "detach", mountPoint],
    stdout: "pipe",
    stderr: "pipe",
  });
  rmSync(mountPoint, { recursive: true, force: true });
}

function mountDmg(dmg: string, productName: string): MountedInstaller | null {
  // macOS makes /var a symlink to /private/var. Tauri refuses a sidecar resolution through a symlink, so mount
  // under the real path.
  const mountPoint = realpathSync(mkdtempSync(join(tmpdir(), "overture-dmg-")));

  const attached = Bun.spawnSync({
    cmd: [
      "hdiutil",
      "attach",
      "-nobrowse",
      "-readonly",
      "-mountpoint",
      mountPoint,
      dmg,
    ],
    stdout: "pipe",
    stderr: "pipe",
  });

  if (attached.exitCode !== 0) {
    rmSync(mountPoint, { recursive: true, force: true });

    return null;
  }

  const app = bundledAppBinary(mountPoint, productName);

  if (!existsSync(app)) {
    detachVolume(mountPoint);

    return null;
  }

  return {
    app,
    mountPoint,
    detach: () => {
      detachVolume(mountPoint);
    },
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

async function waitForExit(pid: number): Promise<boolean> {
  const deadline = Date.now() + SIDECAR_EXIT_TIMEOUT_MS;

  return new Promise((resolve) => {
    const check = (): void => {
      if (!isAlive(pid)) {
        resolve(true);

        return;
      }

      if (Date.now() >= deadline) {
        resolve(false);

        return;
      }

      setTimeout(check, 250);
    };

    check();
  });
}

function repositoryRoot(): string {
  return join(import.meta.dir, "..");
}

function appPath(triple: string): string | null {
  const override = Bun.env["OVERTURE_SMOKE_APP"];

  if (override !== undefined) {
    return override;
  }

  const candidate = appBinaryCandidates(
    repositoryRoot(),
    process.platform,
    triple,
  ).find((path) => existsSync(path));

  return candidate ?? null;
}

async function runSmoke(app: string): Promise<{
  report: SmokeReport | null;
  reportPath: string;
  exitCode: number;
  stderr: string;
}> {
  const directory = mkdtempSync(join(tmpdir(), "overture-smoke-"));
  const reportPath = join(directory, "report.json");

  const child = Bun.spawn({
    cmd: [app, `--smoke-report=${reportPath}`],
    stdout: "pipe",
    stderr: "pipe",
  });

  const stderr = new Response(child.stderr).text();

  const timeout = setTimeout(() => {
    child.kill();
  }, SMOKE_TIMEOUT_MS);

  const exitCode = await child.exited;

  clearTimeout(timeout);

  const text = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : null;
  const report = text === null ? null : readSmokeReport(text);

  if (report?.engine === undefined) {
    rmSync(directory, { recursive: true, force: true });
  }

  return {
    report,
    reportPath,
    exitCode,
    stderr: await stderr,
  };
}

async function main(): Promise<void> {
  const root = repositoryRoot();
  const { platform } = process;

  const triple =
    Bun.env["TAURI_ENV_TARGET_TRIPLE"] ?? hostTriple(platform, process.arch);

  const problems: string[] = [];
  const installer = findInstaller(root, platform, triple);
  let mounted: MountedInstaller | null = null;
  let app = appPath(triple);

  if (installer === null) {
    // Windows and macOS prove the installer itself (§20). On Linux the devbox boots the debug build next to its
    // sidecar and resources, so a missing bundle is information, not a failure.
    if (installerIsRequired(platform)) {
      problems.push(
        "no NSIS/DMG installer artifact found in the bundle output",
      );
    } else {
      process.stdout.write(
        "smoke: no Linux package artifact in the bundle output (devbox debug build)\n",
      );
    }
  } else {
    process.stdout.write(
      `smoke: installer ${installer} (${String(statSync(installer).size)} bytes)\n`,
    );
  }

  if (
    platform === "darwin" &&
    Bun.env["OVERTURE_SMOKE_APP"] === undefined &&
    installer?.endsWith(".dmg") === true
  ) {
    mounted = mountDmg(installer, "Overture");

    if (mounted === null) {
      problems.push(
        `could not mount the DMG and find the packaged app: ${installer}`,
      );
    } else {
      const { mountPoint, app: mountedApp } = mounted;

      process.stdout.write(`smoke: mounted ${mountPoint}\n`);
      app = mountedApp;
    }
  }

  if (app === null) {
    problems.push("no built app binary found; build the desktop app first");
  }

  if (app !== null) {
    process.stdout.write(`smoke: launching ${app}\n`);

    const result = await runSmoke(app);

    problems.push(...validateSmokeReport(result.report, result.reportPath));

    if (result.exitCode !== 0) {
      problems.push(`the app exited with code ${String(result.exitCode)}`);
    }

    if (result.stderr.trim().length > 0) {
      process.stdout.write(`smoke: app stderr\n${result.stderr}\n`);
    }

    const enginePid = result.report?.engine?.pid;

    if (enginePid !== undefined) {
      const exited = await waitForExit(enginePid);

      if (!exited) {
        problems.push(
          `the sidecar process ${String(enginePid)} survived the app exit`,
        );
      }
    }

    if (result.report?.ok === true) {
      process.stdout.write(
        [
          "smoke: report",
          `  engine:     port ${String(result.report.engine?.port)} pid ${String(result.report.engine?.pid)}`,
          `  health:     ${String(result.report.engine?.authenticatedStatus)} with token, ${String(result.report.engine?.unauthenticatedStatus)} without`,
          `  ui:         ${String(result.report.engine?.uiStatus)} ${result.report.engine?.uiContentType ?? ""}`,
          `  migrations: ${result.report.migrations?.dir ?? "missing"} (${String(result.report.migrations?.files ?? 0)} files)`,
          `  tray:       ${String(result.report.tray)}`,
          `  window:     ${result.report.window?.navigatedUrl ?? "not navigated"}`,
        ].join("\n"),
      );
      process.stdout.write("\n");

      rmSync(dirname(result.reportPath), { recursive: true, force: true });
    }
  }

  mounted?.detach();

  if (problems.length > 0) {
    for (const problem of problems) {
      process.stderr.write(`smoke: ${problem}\n`);
    }

    process.exitCode = 1;

    return;
  }

  process.stdout.write("smoke: ok\n");
}

if (import.meta.main) {
  await main();
}
