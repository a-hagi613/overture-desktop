/**
 * The desktop-only screens' own words (issue #182): Health, Live view and the update banner.
 *
 * These strings live here rather than in the copied Overture `web/shared/copy.ts`, which stays byte-identical to
 * Overture. Every sentence says what the engine actually reports, and never promises a number the engine does not
 * send (`docs/SPEC.md` §2).
 */

/** Health screen copy. */
export const healthCopy = {
  aiRow: "AI",
  browserRow: "Browser",
  bundleFailed: "The bundle could not be made. Try again.",
  bundleReady: (bundleId: string) => `Bundle ${bundleId} is ready.`,
  checkColumn: "Check",
  checksSubtitle:
    "What the engine reports right now. It refreshes every 15 seconds.",
  checksTitle: "Engine checks",
  databaseMetric: "Database",
  diagnosticsBody:
    "A redacted file you can send to support. Screenshots and traces stay out unless the engine adds them later.",
  diagnosticsSubtitle: "The support file for this computer",
  diagnosticsTitle: "Diagnostics",
  engineMetric: "Engine",
  engineRow: "Engine",
  heading: "Health",
  lastPollRow: "Last job poll",
  lead: "What your engine reports right now.",
  loading: "Reading the engine's health…",
  loadFailed: "The engine did not answer its health check.",
  makeBundle: "Make diagnostics bundle",
  metricsLabel: "Engine health at a glance",
  moreMetrics:
    "Job counts, drops by reason, queue sizes, captcha rates, AI spend and memory come from the engine's health detail, which it does not report yet.",
  neverPolled: "Never polled",
  notOk: "Not working",
  ok: "Working",
  retry: "Try again",
  statusColumn: "What the engine reports",
  uptimeMetric: "Uptime",
  uptimeRow: "Uptime",
  versionMetric: "Version",
  versionRow: "Version",
} as const;

/** The plain sentences a database, browser or AI state maps to. */
export const healthStatusCopy = {
  aiOk: "Working",
  aiPausedBudget: "Paused — the AI budget is used up",
  aiPausedTestingCap: "Paused — the testing limit is reached",
  aiPauseBudgetDetail: "Matching and preparation wait until the budget resets.",
  aiPauseBudgetTitle: "AI work is paused: the AI budget is used up.",
  aiPauseTestingDetail: "Preparation resumes when the testing limit resets.",
  aiPauseTestingTitle: "AI work is paused: the testing limit is reached.",
  browserClosed: "Closed",
  browserError: "Not working",
  browserReady: "Ready",
  databaseError: "Not working",
  databaseLocked: "Busy (database locked)",
  databaseOk: "Working",
} as const;

/** Live view copy. */
export const liveCopy = {
  clickLabel: "Click in the application page",
  handBack: "Hand back to the engine",
  heading: "Live view",
  hint: "The engine drives this page until you take over.",
  holding: "You have the wheel. The engine waits while you work.",
  lead: "Watch the application page as the engine fills it, and take over when it needs you.",
  noApplication:
    "Open the Live view from an application that is being submitted.",
  offline: "The application page is closed.",
  sendText: "Send text",
  statusEnded: "Closed",
  statusLive: "Live",
  statusTakenOver: "Your turn",
  takeOver: "Take over",
  typeLabel: "Type into the application page",
  typePlaceholder: "Type a value, then press Enter",
  waiting: "Waiting for the first frame…",
} as const;

/** Update banner copy. */
export const updateCopy = {
  installFailed: "The update could not be installed. Try Restart again.",
  later: "Later",
  ready: (version: string) =>
    `Overture ${version} is ready. Restart to use it.`,
  restartBlocked:
    "An application is being submitted, so Overture cannot restart yet.",
  restartNow: "Restart now",
} as const;

/** The words on the desktop-only screens (`docs/SPEC.md` §11.1). Phone pairing has its own `pairing-copy.ts`. */
export const desktopSignInCopy = {
  body: "Overture works from your own computer. Sign in once with Google to link this app to your account.",
  waiting: "Waiting for your browser…",
  browser:
    "Your browser opened the sign-in page. Finish there, then come back to this window; it will move on by itself.",
  unreachable:
    "Cannot reach the Overture server. Check your internet connection; Overture keeps trying.",
} as const;

/** Verification mail (`docs/SPEC.md` §12): connect the mailbox the engine reads codes from. */
export const mailCopy = {
  appPasswordHelp:
    "Paste the 16-character app password your mail provider generated. It is sealed on this computer and never shown again.",
  appPasswordLabel: "App password",
  appPasswordLength: "An app password is exactly 16 characters.",
  body: "Overture reads verification codes and links from known employer mail, and nothing else. The mailbox is opened read-only, and mail text never goes to AI.",
  connected: (host: string, user: string) => `Connected to ${host} as ${user}.`,
  deleteCancel: "Keep it",
  deleteConfirm: "Yes, disconnect",
  deleteFailed: "The mailbox could not be disconnected. Try again.",
  disconnect: "Disconnect",
  disconnecting: "Disconnecting…",
  guideGmail:
    "Gmail: turn on 2-step verification, then create an app password for Overture.",
  guideHeading: "How to make an app password",
  guideIcloud: "iCloud: use an app-specific password from your Apple account.",
  guideOutlook:
    "Outlook: turn on two-step verification, then create an app password.",
  heading: "Verification mail",
  hostHelp:
    "For Gmail use imap.gmail.com. Add :port only when the server is not on 993.",
  hostLabel: "Mail server",
  lead: "Connect the mailbox Overture reads verification codes from.",
  loading: "Reading the mailbox settings…",
  loadFailed: "The mailbox settings could not be read. Try again.",
  notConnected: "No mailbox connected yet.",
  passwordStored:
    "The app password is sealed in this computer's keychain and never shown again, not even masked.",
  required: "This field is required.",
  retry: "Try again",
  save: "Connect mailbox",
  saved: "Mailbox connected and sealed on this computer.",
  saveFailed: "The mailbox could not be saved. Try again.",
  saving: "Connecting…",
  test: "Check mailbox",
  testFailed: "The check could not run. Try again.",
  testing: "Checking…",
  title: "Mailbox",
  userHelp: "The full address of the mailbox, such as you@example.com.",
  userLabel: "Mailbox address",
} as const;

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

/** Account-menu labels for the desktop-only screens (`docs/SPEC.md` §12, §17). */
export const desktopMenuCopy = {
  health: "Health",
  mail: "Mailbox",
  pair: "Pair phone",
  recovery: "Recovery",
} as const;
