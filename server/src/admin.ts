/**
 * `bun run admin …` (`docs/SPEC.md` §11.4): invite, plan and revoke, over `/v1/admin/*` with `ADMIN_TOKEN`.
 *
 * There is no admin web UI. The CLI reads `PUBLIC_ORIGIN` and `ADMIN_TOKEN` from the environment (Bun loads
 * `.env`), prints only the server's short JSON answer and never echoes a token. Network and argument handling are
 * separated so the parsing is unit-tested without touching the network.
 */

import { PlanKindSchema } from "@overture/shared/plans";
import type { PlanKind } from "@overture/shared/plans";

export const USAGE = `usage: bun run admin <command>

  invite <email>            invite one person
  plan <email> <plan>       set a plan: trial, week, month or owner
  revoke <email>            revoke access

Reads PUBLIC_ORIGIN and ADMIN_TOKEN from the environment.`;

export type AdminCommand =
  | { kind: "invite"; email: string }
  | { kind: "plan"; email: string; plan: PlanKind }
  | { kind: "revoke"; email: string };

export interface AdminParseFailure {
  message: string;
}

/**
 * Parses the CLI arguments.
 * @param args The arguments after `bun run admin`.
 * @returns The command, or a plain reason it is invalid.
 */
export function parseAdminCommand(
  args: readonly string[],
): AdminCommand | AdminParseFailure {
  const [kind, email, plan] = args;

  if (
    kind === undefined ||
    kind === "--help" ||
    kind === "-h" ||
    kind === "help"
  ) {
    return { message: USAGE };
  }

  if (kind !== "invite" && kind !== "plan" && kind !== "revoke") {
    return { message: `unknown command "${kind}"\n\n${USAGE}` };
  }

  if (email === undefined || email.trim() === "" || !email.includes("@")) {
    return { message: `"${kind}" needs an email address\n\n${USAGE}` };
  }

  if (kind === "plan") {
    const parsed = PlanKindSchema.safeParse(plan);

    if (!parsed.success) {
      return {
        message: `"plan" needs one of trial, week, month or owner\n\n${USAGE}`,
      };
    }

    return { kind, email: email.trim().toLowerCase(), plan: parsed.data };
  }

  if (plan !== undefined) {
    return { message: `"${kind}" takes only an email address\n\n${USAGE}` };
  }

  return { kind, email: email.trim().toLowerCase() };
}

export interface AdminRequest {
  path: string;
  body: Record<string, string>;
}

/**
 * The HTTP request one command makes.
 * @param command A parsed command.
 * @returns The path and JSON body.
 */
export function adminRequestFor(command: AdminCommand): AdminRequest {
  switch (command.kind) {
    case "invite": {
      return { path: "/v1/admin/invite", body: { email: command.email } };
    }

    case "plan": {
      return {
        path: "/v1/admin/plan",
        body: { email: command.email, plan: command.plan },
      };
    }

    case "revoke": {
      return { path: "/v1/admin/revoke", body: { email: command.email } };
    }

    default: {
      return command;
    }
  }
}

export interface AdminEnvironment {
  origin: string;
  token: string;
}

export interface AdminHttpRequest {
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export interface AdminIo {
  fetch: (url: string, init: AdminHttpRequest) => Promise<Response>;
  write: (text: string) => void;
  writeError: (text: string) => void;
}

/**
 * Runs one parsed command against the Worker.
 * @param command The command.
 * @param environment The public origin and the admin token.
 * @param io The network and output ports.
 * @returns The process exit code.
 */
export async function runAdminCommand(
  command: AdminCommand,
  environment: AdminEnvironment,
  io: AdminIo,
): Promise<number> {
  const request = adminRequestFor(command);
  const url = `${environment.origin.replace(/\/+$/u, "")}${request.path}`;

  let response: Response;

  try {
    response = await io.fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${environment.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(request.body),
    });
  } catch {
    io.writeError(`admin: could not reach ${environment.origin}\n`);

    return 1;
  }

  const text = await response.text();

  if (!response.ok) {
    io.writeError(`admin: HTTP ${String(response.status)} ${text}\n`);

    return 1;
  }

  io.write(`${text}\n`);

  return 0;
}

/**
 * The CLI entry point.
 * @param args The arguments after `bun run admin`.
 * @returns The process exit code.
 */
export async function main(args: readonly string[]): Promise<number> {
  const parsed = parseAdminCommand(args);

  if ("message" in parsed) {
    const isHelp = parsed.message === USAGE;

    (isHelp ? process.stdout : process.stderr).write(`${parsed.message}\n`);

    return isHelp ? 0 : 2;
  }

  const origin = process.env.PUBLIC_ORIGIN?.trim() ?? "";
  const token = process.env.ADMIN_TOKEN?.trim() ?? "";

  if (origin === "" || token === "") {
    process.stderr.write(
      "admin: set PUBLIC_ORIGIN and ADMIN_TOKEN in the environment (or .env)\n",
    );

    return 2;
  }

  return await runAdminCommand(
    parsed,
    { origin, token },
    {
      fetch: globalThis.fetch,
      write: (text) => process.stdout.write(text),
      writeError: (text) => process.stderr.write(text),
    },
  );
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
