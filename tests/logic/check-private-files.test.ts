import { describe, expect, test } from "bun:test";

import {
  CONTENT_EXEMPT_PATHS,
  privateContentProblems,
  privateFileProblems,
  privatePathProblems,
  PRIVATE_CONTENT_RULES,
} from "../../scripts/check-private-files";

function contentProblems(path: string, content: string): string[] {
  return privateContentProblems(path, content).map((problem) => problem.rule);
}

describe("private files: paths", () => {
  test("allows the files that belong in the repository", () => {
    expect(
      privatePathProblems([
        "docs/SPEC.md",
        "AGENTS.md",
        "fixtures/documents/sample-cv.docx",
        "profile/README.md",
        ".env.example",
        "shared/src/facts.ts",
      ]),
    ).toEqual([]);
  });

  test("rejects private notes, an owner profile and env files", () => {
    expect(
      privatePathProblems(["docs/research/notes.md"]).map(
        (problem) => problem.rule,
      ),
    ).toEqual(["private-notes"]);
    expect(
      privatePathProblems(["overture-private/profile.json"]).map(
        (problem) => problem.rule,
      ),
    ).toEqual(["private-notes"]);
    expect(
      privatePathProblems(["profile/owner.pdf"]).map((problem) => problem.rule),
    ).toEqual(["owner-profile", "personal-document"]);
    expect(
      privatePathProblems([".env.local"]).map((problem) => problem.rule),
    ).toEqual(["env-file"]);
  });

  test("rejects a personal document outside the fixture folder", () => {
    expect(
      privatePathProblems(["docs/resume.pdf"]).map((problem) => problem.rule),
    ).toEqual(["personal-document"]);
  });
});

describe("private files: content", () => {
  test("passes a clean file that mentions the development machine generically", () => {
    expect(
      contentProblems(
        "docs/SPEC.md",
        "Real applications only from a real user's machine. The devbox never submits to a real ATS.",
      ),
    ).toEqual([]);
  });

  test("catches an agent delegation policy marker", () => {
    expect(
      contentProblems("AGENTS.md", "<!-- orca-delegation-policy:start -->"),
    ).toContain("agent-delegation-policy");
  });

  test("catches a Tailscale address", () => {
    expect(
      contentProblems("README.md", "open http://100.64.12.7:3000 for the app"),
    ).toContain("tailscale-address");
  });

  test("catches VNC details, a home directory and the notification topic", () => {
    expect(
      contentProblems("README.md", "password is in vnc-password.txt"),
    ).toContain("vnc");
    expect(
      contentProblems("README.md", "see /home/ubuntu/orca/overture"),
    ).toContain("home-directory");
    expect(
      contentProblems("README.md", "the ntfy-topic file holds it"),
    ).toContain("notification-topic");
  });

  test("catches a personal mail address", () => {
    expect(
      contentProblems("docs/notes.md", "contact ada.lovelace@gmail.com"),
    ).toContain("personal-email");
    expect(
      contentProblems("docs/notes.md", "contact ada@example.test"),
    ).toEqual([]);
  });

  test("catches a pasted private key", () => {
    expect(
      contentProblems("fixtures/key.pem", "-----BEGIN PRIVATE KEY-----"),
    ).toContain("private-key");
  });

  test("catches host tooling names and a development machine URL", () => {
    expect(
      contentProblems("README.md", "run devbox-alerts when the box misbehaves"),
    ).toContain("devbox-tooling");
    expect(
      contentProblems("README.md", "http://some-machine:6080/vnc.html"),
    ).toContain("host-port-url");
  });

  test("keeps localhost and loopback out of the URL rule", () => {
    expect(
      contentProblems("README.md", "http://127.0.0.1:49152/api/v1/health"),
    ).toEqual([]);
    expect(contentProblems("README.md", "http://localhost:3000")).toEqual([]);
  });

  test("reports the line number of a leak", () => {
    const problems = privateContentProblems(
      "README.md",
      "one\ntwo\n100.64.0.1\n",
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]?.line).toBe(3);
  });

  test("every rule has a reason a reader can act on", () => {
    for (const rule of PRIVATE_CONTENT_RULES) {
      expect(rule.reason.length).toBeGreaterThan(20);
    }

    expect(CONTENT_EXEMPT_PATHS).toContain("scripts/check-private-files.ts");
  });

  test("exempts only the guard and its test from content rules", () => {
    expect(contentProblems(CONTENT_EXEMPT_PATHS[0], "vnc-password")).toEqual(
      [],
    );
    expect(contentProblems("scripts/other.ts", "vnc-password")).toContain(
      "vnc",
    );
  });
});

describe("private files: the repository itself", () => {
  test("no tracked file is private", async () => {
    const listed = Bun.spawnSync({
      cmd: ["git", "ls-files", "-z"],
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(listed.exitCode).toBe(0);

    const paths = new TextDecoder()
      .decode(listed.stdout)
      .split("\0")
      .filter((path) => path.length > 0);

    expect(paths.length).toBeGreaterThan(0);

    const textPaths = paths.filter(
      (path) => !path.endsWith(".png") && !path.endsWith(".lock"),
    );

    const contents = await Promise.all(
      textPaths.map(async (path) => Bun.file(path).text()),
    );

    const files = textPaths.map((path, index) => ({
      path,
      content: contents[index] ?? "",
    }));

    expect(privateFileProblems(files)).toEqual([]);
  });
});
