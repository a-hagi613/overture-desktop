import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mailAccount } from "@overture/shared/db/desktop-schema";

import {
  createMailAccountStore,
  MAIL_ACCOUNT_ROW_ID,
} from "../../engine/src/mail/account.ts";
import { DEFAULT_IMAPS_PORT } from "../../engine/src/mail/host.ts";
import { ImapSession } from "../../engine/src/mail/imap/protocol.ts";
import { createMailService } from "../../engine/src/mail/service.ts";
import {
  fakeMailAppPassword,
  TEST_MAIL_HOST,
  TEST_MAILBOX,
} from "./fake-credentials.ts";
import { createVault, generateMasterKey } from "../../engine/src/db/crypto.ts";
import { migrateEngineDatabase } from "../../engine/src/db/migrations.ts";
import { openEngineDatabase } from "../../engine/src/db/open.ts";
import type { EngineDatabase } from "../../engine/src/db/open.ts";

/**
 * The mailbox row and the mail service (`docs/SPEC.md` §12, §14.1): the app password is sealed, the view never
 * carries it, and the service answers null until a mailbox is connected.
 */

describe("§14.1 mail_account row", () => {
  let directory: string;
  let database: EngineDatabase;
  let store: ReturnType<typeof createMailAccountStore>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "overture-p13-mail-"));
    database = openEngineDatabase(join(directory, "engine.db"));
    migrateEngineDatabase(database);

    store = createMailAccountStore({
      database,
      vault: createVault(generateMasterKey()),
    });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { force: true, recursive: true });
  });

  test("stores the app password sealed and never exposes it in the view", () => {
    const appPassword = fakeMailAppPassword();

    const view = store.save({
      appPassword,
      host: TEST_MAIL_HOST,
      user: TEST_MAILBOX,
    });

    expect(view).toEqual({
      configured: true,
      host: TEST_MAIL_HOST,
      user: TEST_MAILBOX,
    });
    expect(JSON.stringify(store.view())).not.toContain(appPassword);

    const [row] = database.db.select().from(mailAccount).all();

    expect(row?.id).toBe(MAIL_ACCOUNT_ROW_ID);
    expect(row?.appPassword).not.toContain(appPassword);
    expect(row?.appPassword.startsWith("v1.")).toBe(true);
    expect(row?.host).not.toContain(TEST_MAIL_HOST);
    expect(row?.host.startsWith("v1.")).toBe(true);
    expect(row?.user).not.toContain(TEST_MAILBOX);
    expect(row?.user.startsWith("v1.")).toBe(true);

    expect(store.credentials()).toEqual({
      appPassword,
      host: TEST_MAIL_HOST,
      port: DEFAULT_IMAPS_PORT,
      secure: true,
      user: TEST_MAILBOX,
    });
  });

  test("replaces the mailbox in place and forgets it on request", () => {
    const first = fakeMailAppPassword();
    const second = fakeMailAppPassword();

    store.save({
      appPassword: first,
      host: TEST_MAIL_HOST,
      user: TEST_MAILBOX,
    });
    store.save({
      appPassword: second,
      host: "imap.mail.example.test",
      user: "sam@example.test",
    });

    expect(database.db.select().from(mailAccount).all()).toHaveLength(1);
    expect(store.view().host).toBe("imap.mail.example.test");
    expect(store.credentials()?.appPassword).toBe(second);

    expect(store.remove()).toBe(true);
    expect(store.view()).toEqual({
      configured: false,
      host: null,
      user: null,
    });
    expect(store.credentials()).toBeNull();
    expect(store.remove()).toBe(false);
  });
});

describe("§12 mail service seam", () => {
  test("answers nothing until a mailbox is connected", async () => {
    const service = createMailService({
      account: { credentials: () => null },
      connect: async () => {
        await Promise.resolve();

        throw new Error("no mailbox is configured, so nothing may connect");
      },
    });

    expect(await service.readCode(new Date("2026-12-01T09:00:00Z"))).toBeNull();
  });

  test("reads the code through the mailbox credentials", async () => {
    const message = [
      "From: Sample <donotreply@myworkdayjobs.com>",
      "Subject: Your verification code",
      "",
      "Your verification code is 771234.",
      "",
    ].join("\r\n");

    const script = [
      "* OK ready",
      "o1 OK LOGIN completed",
      "o2 OK EXAMINE completed",
      "* SEARCH 9",
      "o3 OK SEARCH completed",
      `* 9 FETCH (UID 9 BODY[] {${String(message.length)}}`,
      message,
      ")",
      "o4 OK FETCH completed",
      "* BYE",
      "o5 OK LOGOUT completed",
    ];

    let connectedUser = "";

    const service = createMailService({
      account: {
        credentials: () => ({
          appPassword: fakeMailAppPassword(),
          host: "127.0.0.1",
          port: 9,
          secure: false,
          user: TEST_MAILBOX,
        }),
      },
      connect: async (credentials) => {
        connectedUser = credentials.user;

        const pending = [...script];

        return await ImapSession.open({
          close: async () => {
            await Promise.resolve();
          },
          readBytes: async (count: number) =>
            await Promise.resolve((pending.shift() ?? "").slice(0, count)),
          readLine: async () => await Promise.resolve(pending.shift() ?? ""),
          write: async () => {
            await Promise.resolve();
          },
        });
      },
    });

    expect(await service.readCode(new Date("2026-12-01T09:00:00Z"))).toBe(
      "771234",
    );
    expect(connectedUser).toBe(TEST_MAILBOX);
  });
});
