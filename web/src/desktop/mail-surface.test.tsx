// desktop: unit tests for the desktop-only mailbox surface (`docs/SPEC.md` §12).

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { mailCopy } from "./copy.ts";
import { MailSurface } from "./mail-surface.tsx";
import type { MailSurfaceProps } from "./mail-surface.tsx";
import { EMPTY_MAIL_FORM } from "./mail-state.ts";

const noop = () => {
  // The markup tests never press a control.
};

const CONNECTED = {
  configured: true,
  host: "imap.example.test",
  user: "person@example.test",
} as const;

function render(overrides: Partial<MailSurfaceProps> = {}) {
  const props: MailSurfaceProps = {
    confirming: false,
    deletePending: false,
    onCancelDelete: noop,
    onConfirmDelete: noop,
    onFieldChange: noop,
    onRequestDelete: noop,
    onSave: noop,
    onTest: noop,
    result: null,
    saveFailed: false,
    savePending: false,
    testFailed: false,
    testPending: false,
    value: EMPTY_MAIL_FORM,
    view: CONNECTED,
  };

  const merged = { ...props, ...overrides };

  const handleCancelDelete = merged.onCancelDelete;
  const handleConfirmDelete = merged.onConfirmDelete;
  const handleFieldChange = merged.onFieldChange;
  const handleRequestDelete = merged.onRequestDelete;
  const handleSave = merged.onSave;
  const handleTest = merged.onTest;

  return renderToStaticMarkup(
    <MailSurface
      confirming={merged.confirming}
      deletePending={merged.deletePending}
      onCancelDelete={handleCancelDelete}
      onConfirmDelete={handleConfirmDelete}
      onFieldChange={handleFieldChange}
      onRequestDelete={handleRequestDelete}
      onSave={handleSave}
      onTest={handleTest}
      result={merged.result}
      saveFailed={merged.saveFailed}
      savePending={merged.savePending}
      testFailed={merged.testFailed}
      testPending={merged.testPending}
      value={merged.value}
      view={merged.view}
    />,
  );
}

describe("mailbox surface", () => {
  test("labels the three fields and says which mailbox is connected", () => {
    const html = render();

    expect(html).toContain(mailCopy.hostLabel);
    expect(html).toContain(mailCopy.userLabel);
    expect(html).toContain(mailCopy.appPasswordLabel);
    expect(html).toContain(
      "Connected to imap.example.test as person@example.test.",
    );
    expect(html).toContain('data-testid="mail-status"');
    expect(html).toContain(`id="mail-password"`);
    expect(html).toContain('type="password"');
  });

  test("keeps Save disabled until every field is filled and the password is 16 characters", () => {
    const empty = render();

    const short = render({
      value: {
        appPassword: "too-short",
        host: "imap.example.test",
        user: "person@example.test",
      },
    });

    const ready = render({
      value: {
        appPassword: "abcd-efgh-ijkl-m",
        host: "imap.example.test",
        user: "person@example.test",
      },
    });

    expect(empty).toContain('disabled=""');
    expect(short).toContain('aria-invalid="true"');
    expect(short).toContain(mailCopy.appPasswordLength);
    expect(short).toContain('disabled=""');
    expect(ready).not.toContain('aria-invalid="true"');
    expect(ready).toContain(mailCopy.save);
  });

  test("a computer with no mailbox cannot check or disconnect one", () => {
    const html = render({
      view: { configured: false, host: null, user: null },
    });

    expect(html).toContain(mailCopy.notConnected);
    expect(html).toContain(mailCopy.test);
    expect(html).toContain(mailCopy.disconnect);
    expect(html).toContain('disabled=""');
  });

  test("shows the engine's own reason after a check, good or bad", () => {
    const passed = render({
      result: {
        ok: true,
        text: "Connected to imap.example.test and opened the inbox.",
      },
    });

    const failed = render({
      result: {
        ok: false,
        text: "That address or app password was not accepted.",
      },
    });

    expect(passed).toContain("opened the inbox");
    expect(failed).toContain("was not accepted");
    expect(failed).toContain('data-testid="mail-result"');
    expect(failed).not.toContain("AUTHENTICATIONFAILED");
  });

  test("asks before disconnecting a sealed credential", () => {
    const html = render({ confirming: true });

    expect(html).toContain(mailCopy.deleteConfirm);
    expect(html).toContain(mailCopy.deleteCancel);
  });

  test("announces a failed save or check as an alert", () => {
    expect(render({ saveFailed: true })).toContain('role="alert"');
    expect(render({ testFailed: true })).toContain('role="alert"');
  });
});
