/**
 * The words on the desktop-only screens (`docs/SPEC.md` §11.1, §14.1). Phone pairing has its own
 * `web/src/lib/pairing-copy.ts`.
 */

export const recoveryCopy = {
  title: "Keep a way back into your data",
  lede: "Save one encrypted copy of the key that opens this computer's data. If it is ever lost, this file and its passphrase are the only way back.",
  exportHeading: "Export recovery file",
  body: "The key that opens your data lives in this computer's keychain. If it is ever lost, this file and its passphrase are the only way back. Store the file somewhere safe; we cannot recover it for you.",
  passphrase: "Passphrase",
  passphraseHelp: (count: number) => `At least ${String(count)} characters.`,
  confirm: "Type it again",
  mismatch: "The two passphrases do not match.",
  save: "Save recovery file",
  saving: "Saving",
  saved: (path: string) => `Saved to ${path}`,
  saveFailed: "The file was not saved. Try again.",
} as const;

export const desktopSignInCopy = {
  body: "Overture works from your own computer. Sign in once with Google to link this app to your account.",
  waiting: "Waiting for your browser…",
  browser:
    "Your browser opened the sign-in page. Finish there, then come back to this window; it will move on by itself.",
} as const;
