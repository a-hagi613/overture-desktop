/**
 * Seeds the M2 Live view spec's engine database (`docs/SPEC.md` §6, §10.5).
 *
 * The Playwright runner is Node, so the database work happens in this little Bun child, exactly as the M1 spec's
 * seed CLI does. Every value is invented and the posting points at the local Greenhouse fixture board.
 *
 * Usage: bun tests/e2e/m2-recovery-seed-cli.ts seed --board-url <url> --posting <id> --token <token>
 */

import { seedRecoveryApplication } from "../logic/recovery-fixture.ts";

const RETIRED = "the seed CLI only accepts the seed command";

/**
 * Reads `--name value` pairs.
 * @param argv The arguments after the command.
 * @returns The flag map.
 */
function flagsOf(argv: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();

  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];

    if (name !== undefined && value !== undefined) {
      flags.set(name, value);
    }
  }

  return flags;
}

const command = process.argv.at(2);

if (command === "seed") {
  const flags = flagsOf(process.argv.slice(3));
  const boardUrl = flags.get("--board-url");
  const posting = flags.get("--posting");
  const token = flags.get("--token");

  if (boardUrl === undefined || posting === undefined) {
    throw new Error("seed needs --board-url and --posting");
  }

  const options = {
    answers: [
      {
        fieldId: "first_name",
        flagged: false,
        label: "First Name",
        required: true,
        source: "fact" as const,
        value: "Jane",
      },
      {
        fieldId: "email",
        flagged: false,
        label: "Email",
        required: true,
        source: "fact" as const,
        value: "jane.doe@example.test",
      },
    ],
    boardUrl,
    postingId: posting,
    title: "Data Analyst",
  };

  const seeded = seedRecoveryApplication(
    token === undefined ? options : { ...options, deviceToken: token },
  );

  process.stdout.write(
    `${JSON.stringify({
      applicationId: seeded.applicationId,
      dbPath: seeded.dbPath,
      directory: seeded.directory,
      key: Buffer.from(seeded.key).toString("base64"),
    })}\n`,
  );
} else {
  process.stderr.write(`${RETIRED}\n`);
  process.exitCode = 1;
}
