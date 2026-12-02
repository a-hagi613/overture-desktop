import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { createEngineClient } from "../lib/engine-client.ts";
import { recoveryCopy } from "./copy.ts";
import { RecoveryExportCard } from "./recovery-export-card.tsx";
import {
  MIN_RECOVERY_PASSPHRASE,
  exportRecoveryFile,
  recoveryFormState,
} from "./recovery-export.ts";

const noop = () => {
  // The markup tests never type or submit.
};

const PASSPHRASE = "a long enough passphrase";

interface RenderOptions {
  confirmation?: string;
  failed?: boolean;
  passphrase?: string;
  savedPath?: string | null;
  saving?: boolean;
}

function renderRecovery(options: RenderOptions = {}) {
  return renderToStaticMarkup(
    <RecoveryExportCard
      confirmation={options.confirmation ?? ""}
      failed={options.failed ?? false}
      onConfirmationChange={noop}
      onExport={noop}
      onPassphraseChange={noop}
      passphrase={options.passphrase ?? ""}
      savedPath={options.savedPath ?? null}
      saving={options.saving ?? false}
    />,
  );
}

describe("recovery form (§14.1)", () => {
  test("both passphrase fields are masked rather than shown on screen", () => {
    const html = renderRecovery({ passphrase: PASSPHRASE });

    expect(html.match(/type="password"/gu)).toHaveLength(2);
    expect(html).not.toContain('type="text"');
    expect(html).toContain('autoComplete="new-password"');
  });

  test("a passphrase shorter than the engine's minimum cannot be exported", () => {
    const state = recoveryFormState("short", "short");

    expect(MIN_RECOVERY_PASSPHRASE).toBe(12);
    expect(state.tooShort).toBe(true);
    expect(state.ready).toBe(false);
  });

  test("two matching passphrases of the minimum length are ready, a mismatch is not", () => {
    expect(recoveryFormState(PASSPHRASE, PASSPHRASE).ready).toBe(true);
    expect(recoveryFormState(PASSPHRASE, `${PASSPHRASE}!`).mismatch).toBe(true);
    expect(recoveryFormState(PASSPHRASE, `${PASSPHRASE}!`).ready).toBe(false);
  });

  test("the card disables save and explains the minimum until the form is valid", () => {
    const html = renderRecovery({ passphrase: "short" });

    expect(html).toContain(
      recoveryCopy.passphraseHelp(MIN_RECOVERY_PASSPHRASE),
    );
    expect(html).toContain('disabled=""');
  });

  test("a mismatched confirmation marks the input and names the problem", () => {
    const html = renderRecovery({
      confirmation: "different passphrase",
      passphrase: PASSPHRASE,
    });

    expect(html).toContain(recoveryCopy.mismatch);
    expect(html).toContain('aria-invalid="true"');
  });

  test("a finished export shows the path the engine saved to", () => {
    const html = renderRecovery({
      confirmation: PASSPHRASE,
      passphrase: PASSPHRASE,
      savedPath: "/home/jamie/.overture/recovery.overture-recovery",
    });

    expect(html).toContain(
      recoveryCopy.saved("/home/jamie/.overture/recovery.overture-recovery"),
    );
  });

  test("the export asks the engine's recovery route with the passphrase", async () => {
    const calls: { bodyMatches: boolean; method: string; url: string }[] = [];

    const client = createEngineClient({
      baseUrl: "http://engine.test",
      fetch: async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();

        calls.push({
          bodyMatches:
            init?.body === JSON.stringify({ passphrase: PASSPHRASE }),
          method: init?.method ?? "GET",
          url,
        });

        return await Promise.resolve(
          Response.json({ path: "/home/jamie/recovery.overture-recovery" }),
        );
      },
      token: "tok_test",
    });

    const saved = await exportRecoveryFile(client, PASSPHRASE);

    expect(saved.path).toBe("/home/jamie/recovery.overture-recovery");
    expect(calls[0]?.url).toBe("http://engine.test/api/v1/recovery/export");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.bodyMatches).toBe(true);
  });
});
