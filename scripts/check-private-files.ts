/**
 * The private-files guard: nothing host-specific or personal may enter this public repository.
 *
 * It checks two things: tracked paths that must never be committed (`docs/research/`, `overture-private/`,
 * an owner profile, `.env` files, personal documents) and tracked content that names private host config
 * (agent delegation markers, Tailscale addresses, VNC credentials, absolute home paths, the notification
 * topic, personal mail addresses, private keys).
 *
 * A generic mention of a development machine or of `devbox` in `docs/SPEC.md` and `AGENTS.md` is fine; the
 * patterns below match configuration and identifiers, never the word itself.
 */

export interface PrivateProblem {
  path: string;
  /** The 1-based line of the match, or 0 for a path-only rule. */
  line: number;
  rule: string;
  reason: string;
}

export interface ContentRule {
  rule: string;
  reason: string;
  pattern: RegExp;
}

const PROFILE_DIRECTORY = "profile/";
const PROFILE_KEPT_FILE = "profile/README.md";
const ENV_KEPT_FILE = ".env.example";
const DOCUMENT_DIRECTORY = "fixtures/documents/";
const DOCUMENT_EXTENSIONS = [".pdf", ".docx", ".tex"] as const;

/** Content rules; each match is a leak, wherever it appears in a tracked file. */
export const PRIVATE_CONTENT_RULES: readonly ContentRule[] = [
  {
    rule: "agent-delegation-policy",
    reason:
      "host-specific agent policy markers belong to the agent machine, not this repository",
    pattern: /orca-delegation-policy/u,
  },
  {
    rule: "tailscale-address",
    reason: "a Tailscale 100.x.y.z address names the owner's private network",
    pattern: /\b100\.(?:[0-9]{1,3})\.(?:[0-9]{1,3})\.(?:[0-9]{1,3})\b/u,
  },
  {
    rule: "vnc",
    reason: "VNC details and passwords are private host configuration",
    pattern: /vnc-password|vnc\.html|noVNC/iu,
  },
  {
    rule: "home-directory",
    reason: "an absolute home directory path is host-specific",
    pattern: /\/home\/ubuntu\/|\/Users\/[A-Za-z0-9._-]+\//u,
  },
  {
    rule: "notification-topic",
    reason: "the ntfy topic is a secret the owner keeps off the repository",
    pattern: /ntfy[_-]topic/iu,
  },
  {
    rule: "personal-email",
    reason: "personal mail addresses must not appear in a public repository",
    pattern:
      /[\w.+-]+@(?:gmail|googlemail|outlook|hotmail|yahoo|icloud|proton)\.(?:com|me|de|co\.uk)/iu,
  },
  {
    rule: "private-key",
    reason: "a private key was pasted into a tracked file",
    pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/u,
  },
  {
    rule: "devbox-tooling",
    reason: "host tooling names and paths describe the owner's machine only",
    pattern:
      /devbox-alerts|can-start-worker|orca orchestration|orca-ide|gemini-web-api|~\/\.local\/bin\/heavy/u,
  },
  {
    rule: "host-port-url",
    reason:
      "a development machine URL with a host name and port is host-specific",
    pattern: /https?:\/\/(?!127\.0\.0\.1|localhost)[a-z0-9-]+:\d{2,5}/iu,
  },
];

/**
 * Files exempt from the content rules: this guard and its test necessarily spell the patterns they reject.
 * They are still checked by path, and by gitleaks in CI.
 */
export const CONTENT_EXEMPT_PATHS = [
  "scripts/check-private-files.ts",
  "tests/logic/check-private-files.test.ts",
] as const;

/**
 * Paths that must never be tracked in this public repository.
 * @param paths Repository-relative paths, as `git ls-files` prints them.
 * @returns One problem per offending path.
 */
export function privatePathProblems(
  paths: readonly string[],
): PrivateProblem[] {
  const problems: PrivateProblem[] = [];

  for (const path of paths) {
    const name = path.slice(path.lastIndexOf("/") + 1);

    if (path.startsWith(PROFILE_DIRECTORY) && path !== PROFILE_KEPT_FILE) {
      problems.push({
        path,
        line: 0,
        rule: "owner-profile",
        reason: `owner profile files stay out of the repository (only ${PROFILE_KEPT_FILE} is tracked)`,
      });
    }

    if (
      (name === ".env" || name.startsWith(".env.")) &&
      name !== ENV_KEPT_FILE
    ) {
      problems.push({
        path,
        line: 0,
        rule: "env-file",
        reason: `env files hold secrets (only ${ENV_KEPT_FILE} is tracked)`,
      });
    }

    if (
      path.startsWith("docs/research/") ||
      path.startsWith("overture-private/")
    ) {
      problems.push({
        path,
        line: 0,
        rule: "private-notes",
        reason: "research notes and the private profile folder never enter git",
      });
    }

    const lower = path.toLowerCase();

    const personalDocument = DOCUMENT_EXTENSIONS.some((extension) =>
      lower.endsWith(extension),
    );

    if (personalDocument && !path.startsWith(DOCUMENT_DIRECTORY)) {
      problems.push({
        path,
        line: 0,
        rule: "personal-document",
        reason: `personal documents belong outside the repository (only ${DOCUMENT_DIRECTORY} may hold fixtures)`,
      });
    }
  }

  return problems;
}

/**
 * Scans one tracked file's content for host-specific or personal data.
 * @param path The repository-relative path, used in the problem and to skip the guard's own rule tables.
 * @param content The file as UTF-8 text.
 * @returns One problem per matching line.
 */
export function privateContentProblems(
  path: string,
  content: string,
): PrivateProblem[] {
  if (CONTENT_EXEMPT_PATHS.some((exempt) => exempt === path)) {
    return [];
  }

  const lines = content.split(/\r?\n/u);
  const problems: PrivateProblem[] = [];

  for (const [index, line] of lines.entries()) {
    for (const rule of PRIVATE_CONTENT_RULES) {
      if (rule.pattern.test(line)) {
        problems.push({
          path,
          line: index + 1,
          rule: rule.rule,
          reason: rule.reason,
        });
      }
    }
  }

  return problems;
}

/**
 * Lists every tracked file that must not be in the repository, by path and by content.
 * @param files Tracked files with their text, in repository order.
 * @returns Every problem found; an empty list means the repository is clean.
 */
export function privateFileProblems(
  files: readonly { path: string; content: string }[],
): PrivateProblem[] {
  return files.flatMap((file) => [
    ...privatePathProblems([file.path]),
    ...privateContentProblems(file.path, file.content),
  ]);
}

function trackedFiles(): string[] {
  const listed = Bun.spawnSync({
    cmd: ["git", "ls-files", "-z"],
    stdout: "pipe",
    stderr: "pipe",
  });

  if (listed.exitCode !== 0) {
    throw new Error(
      `git ls-files failed: ${new TextDecoder().decode(listed.stderr).trim()}`,
    );
  }

  return new TextDecoder()
    .decode(listed.stdout)
    .split("\0")
    .filter((path) => path.length > 0);
}

const BINARY_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".icns",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".pdf",
  ".docx",
  ".xlsx",
  ".zip",
  ".gz",
  ".wasm",
  ".mp4",
];

function isTextFile(path: string): boolean {
  const lower = path.toLowerCase();

  const binary = BINARY_EXTENSIONS.some((extension) =>
    lower.endsWith(extension),
  );

  return !binary && !lower.endsWith(".lock");
}

if (import.meta.main) {
  const paths = trackedFiles();
  const textPaths = paths.filter((path) => isTextFile(path));

  const contents = await Promise.all(
    textPaths.map(async (path) => Bun.file(path).text()),
  );

  const files = textPaths.map((path, index) => ({
    path,
    content: contents[index] ?? "",
  }));

  const problems = privateFileProblems(files);

  for (const problem of problems) {
    const where =
      problem.line === 0
        ? problem.path
        : `${problem.path}:${String(problem.line)}`;

    process.stderr.write(
      `private-files: ${where}: ${problem.reason} [${problem.rule}]\n`,
    );
  }

  if (problems.length > 0) {
    process.stderr.write(
      `private-files: ${String(problems.length)} problem(s) in ${String(paths.length)} tracked files\n`,
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `private-files: ${String(paths.length)} tracked files checked, none private\n`,
    );
  }
}
