import { useState } from "react";

import {
  useConfirmPairing,
  useForgetPairing,
  usePairingStatus,
  useStartPairing,
} from "../lib/pairing.ts";
import { PhonePairingCard } from "./phone-pairing-card.tsx";
import { pairingView } from "./pairing-view.ts";

/**
 * The desktop's Phone screen (`docs/SPEC.md` §13). The engine owns the pairing, the QR and the six digits; this
 * route only starts it, shows where it stands, types the code back and forgets it.
 * @returns The pairing route.
 */
export function PhonePairingPage() {
  const status = usePairingStatus();
  const start = useStartPairing();
  const confirm = useConfirmPairing();
  const forget = useForgetPairing();
  const [code, setCode] = useState("");
  const current = status.data;
  const qr = current?.state === "waiting" ? (start.data?.qr ?? null) : null;

  const view = pairingView(
    current,
    qr !== null,
    status.isError || start.isError,
  );

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-6">
      <PhonePairingCard
        code={code}
        confirmFailed={confirm.isError}
        onCodeChange={setCode}
        onConfirm={() => {
          confirm.mutate(code);
        }}
        onForget={() => {
          forget.mutate();
        }}
        onStart={() => {
          start.mutate();
        }}
        qr={qr}
        starting={start.isPending}
        stateName={current?.state}
        view={view}
      />
    </div>
  );
}
