/**
 * Every sentence the phone app shows (`docs/SPEC.md` §13). Phone screens read their words from here, the same rule as
 * the desktop copy module, so the copy lint covers the phone too.
 */
export const phoneCopy = {
  nav: {
    brand: "Overture",
    skipToContent: "Skip to content",
    main: "Phone sections",
    today: "Today",
    ready: "Ready",
    needsYou: "Needs you",
    submitted: "Submitted",
    health: "Health",
  },
  loading: "Reading your computer…",
  unpaired: {
    heading: "Pair this phone",
    body: "Open Overture on your computer and scan its pairing code with this phone.",
    action: "Pair this phone",
  },
  offline: {
    heading: "Your computer is offline",
    waiting: "Waiting to hear from your computer.",
    lastSeen: "Last seen",
  },
  error: {
    heading: "This could not be read from your computer",
    body: "Nothing was changed. Try again in a moment.",
  },
  retry: "Try again",
  today: {
    title: "Today",
    countsHeading: "Your numbers",
    ready: "Ready to review",
    needsYou: "Needs you",
    submittedToday: "Submitted today",
    confirmedToday: "Confirmed today",
    notificationsHeading: "Notifications",
    notificationsBody:
      "Get a quiet alert when new cards are ready or an application needs you. Alerts only say how many, never which company.",
    notificationsAction: "Turn on notifications",
  },
  notifications: {
    on: "Notifications are on for this phone.",
    denied:
      "Notifications are blocked for this site. Allow them in your browser settings, then try again.",
    unsupported: "This browser cannot send notifications.",
    needsHomeScreen:
      "On iPhone, add Overture to your Home Screen first, then turn on notifications from there.",
    error: "Notifications could not be turned on. Try again in a moment.",
  },
  list: {
    empty: "Nothing here right now.",
    emptyHelp:
      "Your computer updates this list as it works. Pull down or wait a moment, then check again.",
    ready: "Ready to review",
    needsYou: "Needs you",
    submitted: "Submitted",
  },
  detail: {
    timeline: "Timeline",
    empty: "No events yet.",
    status: "Status",
    place: "Place",
    readOnly: "Read only. Review and approval happen on your computer.",
  },
  health: {
    title: "Health",
    version: "Version",
    database: "Database",
    browser: "Browser",
    lastPoll: "Last job check",
    never: "Not yet",
    ok: "OK",
  },
  pair: {
    title: "Pair this phone",
    intro:
      "On your computer, open Overture's pairing code. Paste the code text here, or scan it when your browser can read QR codes.",
    inputLabel: "Pairing code text",
    submit: "Pair",
    scanning: "Scanning for a code…",
    refused:
      "This code did not pair. Check that it is the newest code on your computer, and that you are signed in on this site.",
    matchHeading: "Compare this code with your computer",
    matchBody:
      "Both screens must show the same 6 digits. If they match, confirm. If not, cancel and pair again.",
    confirm: "The codes match",
    cancel: "Cancel",
    paired: "This phone is paired.",
    another: "Pair another computer",
    pairedTitle: "This phone",
    signIn: "Sign in on the website first",
  },
  notFound: "There is no phone page at this address.",
} as const;
