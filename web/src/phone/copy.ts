/**
 * Every sentence the phone app shows (`docs/SPEC.md` §13). Phone screens read their words from here, the same rule as
 * the desktop copy module, so the copy lint covers the phone too.
 */
export const phoneCopy = {
  today: {
    title: "Today",
    countsHeading: "Your numbers",
    ready: "Ready to review",
    needsYou: "Needs you",
    submittedToday: "Submitted today",
    confirmedToday: "Confirmed today",
    offlineHeading: "Your computer is offline",
    offlineWaiting: "Waiting to hear from your computer.",
    offlineLastSeen: "Last seen",
    unpairedHeading: "Pair this phone",
    unpairedBody:
      "Open Overture on your computer and scan its pairing code with this phone.",
    errorHeading: "Your numbers could not be read",
    errorBody: "Nothing was changed. Try again in a moment.",
    retry: "Try again",
  },
} as const;
