/**
 * The words of a push notification (`docs/SPEC.md` §13). Counts only: the title and body name the kind of event and
 * how many, never a company, a job or a person. The server builds them from the kind and count, so nothing else can
 * reach a push service.
 */

import type { PUSH_KINDS } from "@overture/shared/server-api";

/** The event kinds a push may name. */
type PushKind = (typeof PUSH_KINDS)[number];

const NOUNS: Record<PushKind, { one: string; many: string }> = {
  ready: { one: "new card", many: "new cards" },
  needs_you: { one: "application needs you", many: "applications need you" },
  submitted: { one: "application submitted", many: "applications submitted" },
  confirmed: { one: "application confirmed", many: "applications confirmed" },
};

/** The notification sent to the browser: a title and a body, nothing else. */
export interface PushMessage {
  title: string;
  body: string;
}

/**
 * The notification for one event.
 * @param kind The event kind.
 * @param count How many events of that kind happened.
 * @returns The title and body, with no identifying text.
 */
export function pushMessageFor(kind: PushKind, count: number): PushMessage {
  const words = count === 1 ? NOUNS[kind].one : NOUNS[kind].many;

  return { title: "Overture", body: `${String(count)} ${words}` };
}
