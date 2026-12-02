// desktop: the desktop-only mailbox adapter (`docs/SPEC.md` §12, §15).

/**
 * The mailbox the engine owns: `GET|PUT|DELETE /api/v1/mail-account` and `POST /api/v1/mail-account/test`.
 *
 * The view carries the connection and never the app password. Every answer is parsed against the shared contract
 * before the screen sees it, so a screen can only show what the engine really reported.
 */

import {
  MailAccountTestResultSchema,
  MailAccountUpdateSchema,
  MailAccountViewSchema,
} from "@overture/shared";
import type {
  MailAccountTestResult,
  MailAccountUpdate,
  MailAccountView,
} from "@overture/shared";

import { engineClient } from "./engine.ts";
import type { EngineClient } from "./engine-client.ts";

const ACCOUNT_PATH = "/api/v1/mail-account";
const TEST_PATH = "/api/v1/mail-account/test";

/**
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The saved host and address, or an unconfigured view.
 */
export async function fetchMailAccount(
  client: EngineClient = engineClient(),
): Promise<MailAccountView> {
  return await client.request("GET", ACCOUNT_PATH, MailAccountViewSchema);
}

/**
 * Stores or replaces the mailbox. The app password goes one way: the engine seals it and the answer never
 * contains it.
 * @param input The host, mailbox address and 16-character app password.
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The connection the engine now reports.
 */
export async function saveMailAccount(
  input: MailAccountUpdate,
  client: EngineClient = engineClient(),
): Promise<MailAccountView> {
  return await client.request("PUT", ACCOUNT_PATH, MailAccountViewSchema, {
    body: MailAccountUpdateSchema.parse(input),
  });
}

/**
 * Forgets the mailbox and its sealed app password.
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The cleared connection.
 */
export async function deleteMailAccount(
  client: EngineClient = engineClient(),
): Promise<MailAccountView> {
  return await client.request("DELETE", ACCOUNT_PATH, MailAccountViewSchema);
}

/**
 * Opens the saved mailbox read-only and asks the engine what happened.
 * @param client The engine client; tests inject one, the app uses the shared loopback client.
 * @returns The engine's one-sentence result, passed through unchanged.
 */
export async function testMailConnection(
  client: EngineClient = engineClient(),
): Promise<MailAccountTestResult> {
  return await client.request("POST", TEST_PATH, MailAccountTestResultSchema);
}
