import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { pairingCopy } from "../lib/pairing-copy.ts";
import { PhonePairingCard } from "./phone-pairing-card.tsx";
import { pairingView } from "./pairing-view.ts";
import type { PairingStatus } from "./pairing-view.ts";

const QR_TEXT = "overture://pair?relay=r1&key=k1&secret=s1";

const noop = () => {
  // The markup tests never press the card's buttons.
};

interface RenderOptions {
  code?: string;
  confirmFailed?: boolean;
  qr?: string | null;
  status?: PairingStatus;
  unavailable?: boolean;
}

function renderPairing(options: RenderOptions = {}) {
  const qr = options.qr ?? null;

  const view = pairingView(
    options.status,
    qr !== null,
    options.unavailable ?? false,
  );

  return renderToStaticMarkup(
    <PhonePairingCard
      code={options.code ?? ""}
      confirmFailed={options.confirmFailed ?? false}
      onCodeChange={noop}
      onConfirm={noop}
      onForget={noop}
      onStart={noop}
      qr={qr}
      starting={false}
      stateName={options.status?.state}
      view={view}
    />,
  );
}

describe("phone pairing card (§13)", () => {
  test("a fresh computer offers the start button and nothing else", () => {
    const html = renderPairing({ status: { state: "none", paired: false } });

    expect(html).toContain(pairingCopy.start);
    expect(html).not.toContain(pairingCopy.confirmHeading);
    expect(html).not.toContain('role="img"');
  });

  test("a waiting pairing shows the engine's QR and waits, without offering start again", () => {
    const html = renderPairing({ qr: QR_TEXT, status: { state: "waiting" } });

    expect(html).toContain(`aria-label="${pairingCopy.qrLabel}"`);
    expect(html).toContain(pairingCopy.waitingStatus);
    expect(html).toContain(pairingCopy.cancel);
    expect(html).not.toContain(pairingCopy.start);
  });

  test("the six-digit check keeps its submit disabled until six digits are typed", () => {
    const short = renderPairing({
      code: "12345",
      status: { state: "confirm", code: "123456" },
    });

    const complete = renderPairing({
      code: "123456",
      status: { state: "confirm", code: "123456" },
    });

    expect(short).toContain(pairingCopy.confirmHeading);
    expect(short).toContain('type="submit"');
    expect(short).toContain('disabled=""');
    expect(complete).not.toContain('disabled=""');
  });

  test("a wrong six digits are announced as a mismatch", () => {
    const html = renderPairing({
      code: "654321",
      confirmFailed: true,
      status: { state: "confirm", code: "123456" },
    });

    expect(html).toContain('role="alert"');
    expect(html).toContain(pairingCopy.mismatch);
  });

  test("an expired pairing explains itself and offers a fresh start", () => {
    const html = renderPairing({ status: { state: "expired" } });

    expect(html).toContain(pairingCopy.expired);
    expect(html).toContain(pairingCopy.start);
  });

  test("a paired computer offers to unpair and says it is paired", () => {
    const html = renderPairing({ status: { state: "none", paired: true } });

    expect(html).toContain(pairingCopy.paired);
    expect(html).toContain(pairingCopy.unpair);
  });
});
