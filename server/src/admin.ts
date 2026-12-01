/**
 * The admin CLI (`bun run admin …`, §11.4). P5 implements the calls; this stub exists so the root script and
 * the README agree during Wave 0, and it refuses to pretend a command worked.
 */

const USAGE = `usage: bun run admin <command>

  invite <email>            invite one person
  plan <email> <plan>       set a plan: trial, week, month or owner
  revoke <email>            revoke access

Implemented by package P5; it calls {PUBLIC_ORIGIN}/v1/admin/* with ADMIN_TOKEN.`;

const main = (args: readonly string[]): number => {
  const [command] = args;

  if (command === undefined || command === "--help" || command === "-h") {
    process.stdout.write(`${USAGE}\n`);

    return command === undefined ? 2 : 0;
  }

  process.stderr.write(
    `admin: "${command}" is not wired yet (package P5)\n${USAGE}\n`,
  );

  return 2;
};

process.exitCode = main(process.argv.slice(2));

export { USAGE as ADMIN_USAGE };
