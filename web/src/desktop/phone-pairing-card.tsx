import { useEffect, useRef } from "react";

import { pairingCopy } from "../lib/pairing-copy.ts";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { dsBody, dsPageTitle } from "../components/ui/ds.ts";
import { Input } from "../components/ui/input.tsx";
import type { PairingView } from "./pairing-view.ts";
import { QrCode } from "./qr-code.tsx";

/** What the pairing card draws and the actions it calls. */
export interface PhonePairingCardProps {
  /** The six digits typed so far, filtered to digits. */
  code: string;
  /** Whether the last confirmation came back as a mismatch. */
  confirmFailed: boolean;
  /** The engine's current state name, so focus can move to the heading when it changes. */
  stateName: PairingStatusName;
  /** The engine's start answer, or null while this window has not started a pairing. */
  qr: string | null;
  /** Whether a start request is in flight. */
  starting: boolean;
  /** Which parts to draw. */
  view: PairingView;
  /** @param code The six digits the person typed. */
  onCodeChange: (code: string) => void;
  /** Keeps the pairing once the typed code matches. */
  onConfirm: () => void;
  /** Forgets the pairing, or cancels a pending one. */
  onForget: () => void;
  /** Starts a pairing and asks the engine for its QR. */
  onStart: () => void;
}

/** The state names the engine reports, without the pair's other fields. */
export type PairingStatusName =
  "none" | "waiting" | "confirm" | "expired" | undefined;

/**
 * The phone pairing card (`docs/SPEC.md` §13): start, scan, type back the six digits, or forget.
 * @param props The card's data and actions.
 * @param props.code The six digits typed so far, filtered to digits.
 * @param props.confirmFailed Whether the last confirmation came back as a mismatch.
 * @param props.stateName The engine's current state name, so focus can move to the heading when it changes.
 * @param props.qr The engine's start answer, or null while this window has not started a pairing.
 * @param props.starting Whether a start request is in flight.
 * @param props.view Which parts to draw.
 * @param props.onCodeChange Receives the six digits the person typed.
 * @param props.onConfirm Keeps the pairing once the typed code matches.
 * @param props.onForget Forgets the pairing, or cancels a pending one.
 * @param props.onStart Starts a pairing and asks the engine for its QR.
 * @returns The pairing card.
 */
export function PhonePairingCard({
  code,
  confirmFailed,
  stateName,
  qr,
  starting,
  view,
  onCodeChange,
  onConfirm,
  onForget,
  onStart,
}: PhonePairingCardProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The button or field the person used can unmount when the state moves on, which would drop focus to the page.
  // Moving focus to the card's heading keeps the next step in reach of the keyboard and screen readers.
  useEffect(() => {
    if (stateName !== undefined && stateName !== "none") {
      headingRef.current?.focus();
    }
  }, [stateName]);

  return (
    <Card ariaLabelledBy="phone-pairing-title" className="space-y-4 p-6">
      <h1
        className={`${dsPageTitle} focus:outline-none`}
        id="phone-pairing-title"
        ref={headingRef}
        tabIndex={-1}
      >
        {pairingCopy.heading}
      </h1>
      <p className={dsBody}>{pairingCopy.body}</p>

      {view.showUnavailable ? (
        <p className="text-sm text-need" role="alert">
          {pairingCopy.unavailable}
        </p>
      ) : null}

      {view.showPaired ? <p className="text-sm">{pairingCopy.paired}</p> : null}

      {view.showStart ? (
        <Button disabled={starting} onClick={onStart} variant="primary">
          {starting ? pairingCopy.starting : pairingCopy.start}
        </Button>
      ) : null}

      {view.showQr && qr !== null ? (
        <div className="space-y-3">
          <QrCode text={qr} />
          <p className={dsBody}>{pairingCopy.waiting}</p>
        </div>
      ) : null}

      {view.showWaiting ? (
        <output className="block text-sm">{pairingCopy.waitingStatus}</output>
      ) : null}

      {view.showConfirm ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            onConfirm();
          }}
        >
          <h2 className="font-sans text-base font-semibold">
            {pairingCopy.confirmHeading}
          </h2>
          <p className={dsBody}>{pairingCopy.confirmBody}</p>
          <label className="block text-sm" htmlFor="phone-pairing-code">
            {pairingCopy.confirmLabel}
          </label>
          <Input
            autoComplete="one-time-code"
            id="phone-pairing-code"
            inputMode="numeric"
            onChange={(event) => {
              onCodeChange(
                event.target.value.replaceAll(/\D/gu, "").slice(0, 6),
              );
            }}
            value={code}
          />
          {confirmFailed ? (
            <p className="text-sm text-need" role="alert">
              {pairingCopy.mismatch}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button disabled={code.length !== 6} submit>
              {pairingCopy.confirm}
            </Button>
          </div>
        </form>
      ) : null}

      {view.showExpired ? (
        <p className="text-sm text-need" role="alert">
          {pairingCopy.expired}
        </p>
      ) : null}

      {view.showCancel ? (
        <Button onClick={onForget} variant="ghost">
          {pairingCopy.cancel}
        </Button>
      ) : null}

      {view.showUnpair ? (
        <Button onClick={onForget} variant="ghost">
          {pairingCopy.unpair}
        </Button>
      ) : null}
    </Card>
  );
}
