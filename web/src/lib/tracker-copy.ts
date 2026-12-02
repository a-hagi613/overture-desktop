/**
 * The Tracker's words, copied from Overture `src/shared/copy.ts` `board` (`0f52307d`) where the desktop shows the
 * same thing. Only the strings a desktop screen can show are here; a string with no data behind it is not ported.
 */
export const trackerCopy = {
  titlePlain: "Application",
  titleItalic: "Tracker",
  views: { label: "Application views", board: "Board", list: "List" },
  lanes: { queue: "Queue", applied: "Applied", closed: "Closed" },
  closed: {
    show: (count: number) => `Show closed (${String(count)})`,
    hide: "Hide closed",
  },
  pills: {
    ready: "Ready to send",
    queued: "Queued · next in line",
    sending: "Sending",
    needsYou: "Needs you",
    checking: "Checking with the employer",
    applied: "Applied",
    closed: "Closed",
  },
  emptyLane: "Nothing here yet",
  showMore: (remaining: number) => `Show more (${String(remaining)} left)`,
  showLess: "Show less",
  locationFallback: "Location not listed",
  matchShort: (score: number) => `${String(score)}%`,
  sheetPosition: (current: number, total: number) =>
    `${String(current)} of ${String(total)}`,
  sheetLabel: "Application detail",
  closeDetail: "Close detail",
  previousCard: "Previous card",
  nextCard: "Next card",
  list: {
    all: "All",
    applicationCol: "Application",
    matchCol: "Match",
    stageCol: "Stage",
    updatedCol: "Updated",
    emptyTitle: "No applications here yet",
    emptyBody: "When Overture finds a match, it appears here and on the board.",
    label: "Applications list",
    updated: (date: string) => `Updated ${date}`,
  },
  stagesLabel: "Stages",
  sectionsLabel: "Application sections",
  tabs: {
    timeline: "Timeline",
    answers: "Answers",
    cover: "Cover letter",
    proof: "Proof",
  },
  proof: {
    sentLabel: "How this was sent",
    noDossier: "No dossier yet. It appears here after submit.",
  },
  timeline: {
    empty: "Nothing has happened yet.",
  },
  answers: {
    empty: "No questions were asked for this application.",
    fromSaved: "From your saved answers",
    fromResume: "From your resume",
    typedHere: "Typed here",
    guessed: "Guessed, check it",
    notAnswered: "Not answered yet",
  },
  cover: {
    empty: "No cover letter was written for this application.",
    whyUs: "Why us",
  },
  job: {
    sectionLabel: "Job",
    location: "Location",
    match: "Match",
    posting: "Posting",
    openPosting: "Open original posting",
  },
  actions: {
    review: "Review and approve",
    needsYou: "Answer on Needs you",
  },
  loadFailed: "Applications could not be loaded right now.",
  retry: "Try again",
  detailLoadFailed: "This application could not be loaded right now.",
  loadingDetail: "Loading the application…",
  offline: "Updates paused. Reconnecting.",
  matchStrongFit: "Strong fit",
} as const;
