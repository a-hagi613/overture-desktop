import { useEffect, useRef, useState } from "react";

import { pairingCopy } from "../../lib/pairing-copy.ts";
import {
  useConfirmPairing,
  useForgetPairing,
  usePairingStatus,
  useStartPairing,
} from "../../lib/pairing.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { Input } from "../ui/input.tsx";
import { QrCode } from "./qr-code.tsx";

/**
 * The phone pairing card (`docs/SPEC.md` §13): start, scan, type back the six digits, or forget.
 * @returns The pairing card.
 */
export function PhoneSection() {
  const status = usePairingStatus();
  const start = useStartPairing();
  const confirm = useConfirmPairing();
  const forget = useForgetPairing();
  const [code, setCode] = useState("");
  const current = status.data;
  const unavailable = status.isError || start.isError;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stateName = current?.state;

  // The button or field the person used can unmount when the state moves on, which would drop focus to the page.
  // Moving focus to the card's heading keeps the next step in reach of the keyboard and screen readers.
  useEffect(() => {
    if (stateName !== undefined && stateName !== "none") {
      headingRef.current?.focus();
    }
  }, [stateName]);

  return (
    <Card ariaLabelledBy="phone-section-title" className="space-y-4 p-6">
      <h2
        className="font-sans text-panel-title font-semibold focus:outline-none"
        id="phone-section-title"
        ref={headingRef}
        tabIndex={-1}
      >
        {pairingCopy.heading}
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {pairingCopy.body}
      </p>

      {unavailable ? (
        <p className="text-sm text-need" role="alert">
          {pairingCopy.unavailable}
        </p>
      ) : null}

      {current?.state === "none" && current.paired ? (
        <p className="text-sm">{pairingCopy.paired}</p>
      ) : null}

      {current === undefined ||
      current.state === "none" ||
      current.state === "expired" ? (
        <Button
          disabled={start.isPending}
          onClick={() => {
            start.mutate();
          }}
          variant="primary"
        >
          {start.isPending ? pairingCopy.starting : pairingCopy.start}
        </Button>
      ) : null}

      {start.data !== undefined && current?.state === "waiting" ? (
        <div className="space-y-3">
          <QrCode text={start.data.qr} />
          <p className="text-sm text-muted-foreground">{pairingCopy.waiting}</p>
          <output className="block text-sm">{pairingCopy.waitingStatus}</output>
        </div>
      ) : null}

      {current?.state === "waiting" && start.data === undefined ? (
        <output className="block text-sm">{pairingCopy.waitingStatus}</output>
      ) : null}

      {current?.state === "confirm" ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            confirm.mutate(code);
          }}
        >
          <h3 className="font-sans text-base font-semibold">
            {pairingCopy.confirmHeading}
          </h3>
          <p className="text-sm text-muted-foreground">
            {pairingCopy.confirmBody}
          </p>
          <label className="block text-sm" htmlFor="phone-pairing-code">
            {pairingCopy.confirmLabel}
          </label>
          <Input
            autoComplete="one-time-code"
            id="phone-pairing-code"
            inputMode="numeric"
            onChange={(value) => {
              setCode(value.replaceAll(/\D/gu, "").slice(0, 6));
            }}
            value={code}
          />
          {confirm.isError ? (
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

      {current?.state === "expired" ? (
        <p className="text-sm text-need" role="alert">
          {pairingCopy.expired}
        </p>
      ) : null}

      {current?.state === "waiting" || current?.state === "confirm" ? (
        <Button
          onClick={() => {
            forget.mutate();
          }}
          variant="ghost"
        >
          {pairingCopy.cancel}
        </Button>
      ) : null}

      {current?.state === "none" && current.paired ? (
        <Button
          onClick={() => {
            forget.mutate();
          }}
          variant="ghost"
        >
          {pairingCopy.unpair}
        </Button>
      ) : null}
    </Card>
  );
}
