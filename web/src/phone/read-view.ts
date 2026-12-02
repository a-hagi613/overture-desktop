/**
 * What a phone screen shows for one read (`docs/SPEC.md` §13). A pure mapping from the relay's outcome to a view, so
 * every state a screen can be in is tested without a browser. An answer that does not match its schema is an error,
 * never a guessed value, and offline is never shown as an empty list.
 */

import type { z } from "zod";

import type { RequestOutcome } from "./relay-client.ts";

/** Every state a read-only screen can be in. */
export type ReadView<T> =
  | { kind: "ready"; value: T }
  | { kind: "offline"; lastSeen: string | null }
  | { kind: "unpaired" }
  | { kind: "error" };

/**
 * Maps a relay outcome to a read view, parsing the body against the schema.
 * @param outcome What the relay returned.
 * @param schema The shape the body must have.
 * @param lastSeen The last time the desktop answered, as an ISO string, or null when it never has.
 * @returns The view to show.
 */
export function readViewFrom<S extends z.ZodType>(
  outcome: RequestOutcome,
  schema: S,
  lastSeen: string | null,
): ReadView<z.infer<S>> {
  if (outcome.kind === "unpaired") {
    return { kind: "unpaired" };
  }

  if (outcome.kind === "offline") {
    return { kind: "offline", lastSeen };
  }

  if (outcome.status !== 200) {
    return { kind: "error" };
  }

  const parsed = parseBody(outcome.body, schema);

  if (parsed === null) {
    return { kind: "error" };
  }

  return { kind: "ready", value: parsed };
}

/**
 * Parses a relay body against a schema.
 * @param body The body text the desktop sent.
 * @param schema The shape the body must have.
 * @returns The parsed value, or null when it is not JSON or does not match.
 */
function parseBody<S extends z.ZodType>(
  body: string,
  schema: S,
): z.infer<S> | null {
  try {
    const parsed = schema.safeParse(JSON.parse(body));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
