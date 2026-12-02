/** The words on the phone pairing card in Settings (`docs/SPEC.md` §13). Kept apart so the card has one place to read from. */
export const pairingCopy = {
  heading: "Phone",
  body: "Pair your phone to see today's progress from anywhere. Nothing is sent to the phone except counts and a read-only view.",
  start: "Pair a phone",
  starting: "Starting…",
  waiting: "Scan this code with your phone. It expires in five minutes.",
  waitingStatus: "Waiting for your phone…",
  confirmHeading: "Check the six digits",
  confirmBody:
    "Your phone shows six digits too. Type them here to keep this pairing.",
  confirmLabel: "Six digits from your phone",
  confirm: "Keep this pairing",
  mismatch: "Those digits do not match. Check the phone and try again.",
  expired: "The code expired before your phone finished. Start again.",
  cancel: "Cancel",
  paired: "Your phone is paired.",
  unpair: "Unpair phone",
  unavailable: "The phone pairing is not available right now.",
  qrLabel: "Pairing code for your phone",
} as const;
