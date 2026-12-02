import { randomUUID } from "node:crypto";

/**
 * Values for the P13 credential fixtures (`docs/SPEC.md` §12, §16).
 *
 * This repo is public, and a literal password sitting next to a real provider's host looks exactly like a leaked
 * credential to a secret scanner. These helpers therefore build a fake at runtime from a UUID, and every host
 * the fixtures use is a reserved `example.test` name, so no credential-shaped string is committed at all.
 */

/** A mailbox host name reserved for tests; it can never resolve to a real provider. */
export const TEST_MAIL_HOST = "imap.example.test";

/** A mailbox address reserved for tests. */
export const TEST_MAILBOX = "alex@example.test";

/**
 * A fake mailbox app password, different on every call.
 *
 * @returns A value that is only ever used inside a test.
 */
export function fakeMailAppPassword() {
  return `test-only-${randomUUID()}`;
}

/**
 * A fake tenant account password, different on every call.
 *
 * @returns A value that is only ever used inside a test.
 */
export function fakeTenantPassword() {
  return `test-only-${randomUUID()}`;
}
