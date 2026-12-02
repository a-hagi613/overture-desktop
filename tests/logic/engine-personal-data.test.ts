import { afterEach, describe, expect, test } from "bun:test";

import {
  atsAccounts,
  mailAccount,
  userResumes,
} from "@overture/shared/db/desktop-schema";

import { createAtsAccountStore } from "../../engine/src/ats/accounts/store.ts";
import { sealPlaintextPersonalData } from "../../engine/src/db/personal-data.ts";
import { createVault, generateMasterKey } from "../../engine/src/db/crypto.ts";
import {
  MAIL_ACCOUNT_ROW_ID,
  createMailAccountStore,
} from "../../engine/src/mail/account.ts";
import { readStoredResume } from "../../engine/src/prep/stored-resume.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const MAILBOX = "fake.person@example.test";
const RESUME_FILE = "Fake_Person_CV.pdf";

const harnesses: EngineHarness[] = [];

/**
 * A fresh migrated database with the real vault.
 * @returns The engine harness.
 */
function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

afterEach(() => {
  for (const created of harnesses.splice(0)) {
    created.close();
  }
});

/**
 * Inserts one plaintext mailbox row, as an earlier build would have written it.
 * @param engine The harness.
 * @param filename The plaintext resume file name.
 */
function seedPlaintextPersonalData(
  engine: EngineHarness,
  filename = RESUME_FILE,
) {
  engine.database.db
    .insert(mailAccount)
    .values({
      appPassword: engine.vault.seal(
        "mail_account",
        MAIL_ACCOUNT_ROW_ID,
        "fake-app-password",
      ),
      host: "imap.gmail.com",
      id: MAIL_ACCOUNT_ROW_ID,
      user: MAILBOX,
    })
    .run();

  engine.database.db
    .insert(atsAccounts)
    .values({
      ats: "workday",
      createdAt: "2026-12-01T10:00:00.000Z",
      email: MAILBOX,
      id: "workday:sampleco",
      lastLoginAt: null,
      password: engine.vault.seal(
        "ats_accounts",
        "workday:sampleco",
        "fake-tenant-password",
      ),
      tenant: "sampleco",
    })
    .run();

  engine.database.db
    .insert(userResumes)
    .values({
      extractedText: engine.vault.seal(
        "user_resumes",
        "resume_1",
        "Fake resume text",
      ),
      filename,
      id: "resume_1",
      linesJson: engine.vault.seal("user_resumes", "resume_1", "[]"),
      uploadedAt: "2026-12-01T10:00:00.000Z",
    })
    .run();
}

describe("§14.1 plaintext personal-data backfill", () => {
  test("seals the mailbox, ATS email and resume filename, and the stores still read them", () => {
    const engine = harness();

    seedPlaintextPersonalData(engine);

    const result = sealPlaintextPersonalData(engine);

    expect(result.rows).toBe(3);

    const mailRow = engine.database.db.select().from(mailAccount).get();
    const atsRow = engine.database.db.select().from(atsAccounts).get();
    const resumeRow = engine.database.db.select().from(userResumes).get();

    for (const stored of [
      mailRow?.host,
      mailRow?.user,
      atsRow?.email,
      resumeRow?.filename,
    ]) {
      expect(stored?.startsWith("v1.")).toBe(true);
    }

    expect(JSON.stringify([mailRow, atsRow, resumeRow])).not.toContain(MAILBOX);
    expect(JSON.stringify([mailRow, atsRow, resumeRow])).not.toContain(
      RESUME_FILE,
    );

    const mail = createMailAccountStore(engine);

    expect(mail.view()).toEqual({
      configured: true,
      host: "imap.gmail.com",
      user: MAILBOX,
    });
    expect(mail.credentials()?.appPassword).toBe("fake-app-password");

    const accounts = createAtsAccountStore(engine);

    expect(accounts.get("workday", "sampleco")?.email).toBe(MAILBOX);

    expect(readStoredResume(engine)).toMatchObject({
      filename: RESUME_FILE,
      lines: [],
    });
  });

  test("is idempotent: a second pass changes nothing", () => {
    const engine = harness();

    seedPlaintextPersonalData(engine);

    expect(sealPlaintextPersonalData(engine).rows).toBe(3);

    const before = {
      mail: engine.database.db.select().from(mailAccount).get(),
      resume: engine.database.db.select().from(userResumes).get(),
    };

    expect(sealPlaintextPersonalData(engine).rows).toBe(0);
    expect({
      mail: engine.database.db.select().from(mailAccount).get(),
      resume: engine.database.db.select().from(userResumes).get(),
    }).toEqual(before);
  });

  test("seals only the plaintext columns of a mixed row", () => {
    const engine = harness();

    const sealedHost = engine.vault.seal(
      "mail_account",
      MAIL_ACCOUNT_ROW_ID,
      "imap.gmail.com",
    );

    engine.database.db
      .insert(mailAccount)
      .values({
        appPassword: engine.vault.seal(
          "mail_account",
          MAIL_ACCOUNT_ROW_ID,
          "fake-app-password",
        ),
        host: sealedHost,
        id: MAIL_ACCOUNT_ROW_ID,
        user: MAILBOX,
      })
      .run();

    expect(sealPlaintextPersonalData(engine).rows).toBe(1);

    const row = engine.database.db.select().from(mailAccount).get();

    expect(row?.host).toBe(sealedHost);
    expect(row?.user.startsWith("v1.")).toBe(true);
    expect(createMailAccountStore(engine).view().user).toBe(MAILBOX);
  });

  test("recovery mode skips the pass and the plaintext-compat read still works", () => {
    const engine = harness();

    seedPlaintextPersonalData(engine, "Plain_Resume.pdf");

    expect(sealPlaintextPersonalData(engine, { recoveryMode: true }).rows).toBe(
      0,
    );

    const row = engine.database.db.select().from(mailAccount).get();

    expect(row?.user).toBe(MAILBOX);
    expect(createMailAccountStore(engine).view().user).toBe(MAILBOX);
    expect(readStoredResume(engine)?.filename).toBe("Plain_Resume.pdf");
  });

  test("a damaged sealed value is left for open to reject, not re-sealed as plaintext", () => {
    const engine = harness();
    const damaged = `v1.${"A".repeat(16)}.${"B".repeat(10)}.short`;

    engine.database.db
      .insert(mailAccount)
      .values({
        appPassword: engine.vault.seal(
          "mail_account",
          MAIL_ACCOUNT_ROW_ID,
          "fake-app-password",
        ),
        host: engine.vault.seal(
          "mail_account",
          MAIL_ACCOUNT_ROW_ID,
          "imap.gmail.com",
        ),
        id: MAIL_ACCOUNT_ROW_ID,
        user: damaged,
      })
      .run();

    expect(sealPlaintextPersonalData(engine).rows).toBe(0);

    const row = engine.database.db.select().from(mailAccount).get();

    expect(row?.user).toBe(damaged);
    expect(() => createMailAccountStore(engine).view()).toThrow();
  });

  test("a sealed value under another key is not re-sealed or read as plaintext", () => {
    const engine = harness();
    const other = createVault(generateMasterKey());

    engine.database.db
      .insert(mailAccount)
      .values({
        appPassword: engine.vault.seal(
          "mail_account",
          MAIL_ACCOUNT_ROW_ID,
          "fake-app-password",
        ),
        host: engine.vault.seal(
          "mail_account",
          MAIL_ACCOUNT_ROW_ID,
          "imap.gmail.com",
        ),
        id: MAIL_ACCOUNT_ROW_ID,
        user: other.seal("mail_account", MAIL_ACCOUNT_ROW_ID, MAILBOX),
      })
      .run();

    expect(sealPlaintextPersonalData(engine).rows).toBe(0);

    const store = createMailAccountStore(engine);

    expect(() => store.view()).toThrow();
  });
});
