/**
 * Every sentence the desktop UI shows. Screens read their words from here, never from JSX literals, so a wording change
 * is one edit and the copy lint can check the whole surface (Overture's rule, carried into `web/`).
 */
export const copy = {
  nav: {
    main: "Main",
    skipToContent: "Skip to content",
    onboardingProgress: "Onboarding progress",
    brandName: "Overture",
    themeToLight: "Use light theme",
    themeToDark: "Use dark theme",
  },
  placeholder: {
    body: "This screen is built in the next package and lands here when it merges.",
  },
  home: {
    checking: "Checking where you left off",
    engineDown: "The engine is not answering. Check Health, then reload.",
  },
  loading: {
    onboarding: "Loading onboarding",
    facts: "Loading your facts",
    matches: "Finding your first matches",
    settings: "Loading settings",
    plan: "Loading your plan",
    account: "Loading your account",
    bank: "Loading the question bank",
    preferences: "Loading preferences",
  },
  shell: {
    back: "Back",
  },
  steps: {
    "sign-in": {
      label: "Sign in",
      title: "Sign in",
      lede: "Overture works from your own computer. Sign in once with Google to link this app to your account.",
    },
    resume: {
      label: "Resume",
      title: "Add your resume",
      lede: "Drop in one PDF. We read the facts from it and the lines your cover letters can cite.",
    },
    gaps: {
      label: "Fill the gaps",
      title: "Fill the gaps",
      lede: "Check what your resume found, correct anything that is wrong, and answer what it could not. Every answer is saved as a fact you confirmed.",
    },
    preferences: {
      label: "Preferences",
      title: "Pick what you want",
      lede: "These choices are the search. You can change them any time in Settings.",
    },
    plan: {
      label: "Plan",
      title: "Choose how you start",
      lede: "Your trial is ready. Pick a paid plan when you want more applications; Stripe handles the payment in your browser.",
    },
    matches: {
      label: "Matches",
      title: "Your first matches",
      lede: "Here is what the search finds first. Start, and it keeps looking every 30 minutes.",
    },
  },
  signIn: {
    heading: "Sign in with Google",
    body: "We open your browser. Finish signing in there, then come back to this window.",
    button: "Continue with Google",
    waiting: "Waiting for you to finish in your browser.",
    accountUnreachable:
      "We could not reach your Overture account. Check the connection, then try again.",
    openFailed: "Your browser did not open. Try again.",
    waitlistHeading: "You are on the waitlist",
    waitlistBody:
      "Overture is invite-only for now. Once an invite is ready for this Google account, sign in again to continue.",
  },
  resume: {
    uploadHeading: "Upload your resume",
    uploadBody:
      "One PDF. It stays on this computer; only the text the reader needs goes to the AI service.",
    fileLabel: "Resume PDF",
    reading: "Reading your resume",
    notPdf: "Upload a PDF file.",
    readFailed:
      "We could not read that resume. Try the same file again or another PDF.",
    scanned:
      "That PDF has no readable text. If it is a scan or a photo, export a PDF with selectable text and try again.",
    factsHeading: "What we found",
    factsEmpty: "Nothing was found. You can type it in the next step.",
    linesHeading: "Resume lines",
    continue: "Continue",
  },
  gaps: {
    heading: "Check your details",
    editNote:
      "Filled in from your resume. Change anything that is wrong; blank facts stay unanswered.",
    choose: "Choose",
    yes: "Yes",
    no: "No",
    preferNot: "Prefer not to say",
    saveFailed: "Your answers were not saved. Try again.",
    save: "Save and continue",
    saving: "Saving",
    loadFailed: "Your facts did not load. Reload to try again.",
  },
  preferences: {
    rolesHeading: "Roles",
    rolesNone: "No roles picked yet.",
    rolesPicked: (count: number, names: string) =>
      `${String(count)} picked: ${names}`,
    removeRole: (name: string) => `Remove ${name}`,
    categoryLabel: "Role category",
    categories: "Role categories",
    titleWords: "Optional title words",
    titleWordsPlaceholder: "For example: platform",
    add: "Add",
    placesHeading: "Places and work mode",
    placeSearch: "Where do you want to work?",
    placeSearchPlaceholder: "Type a country, region or city",
    placeHelp: "Type at least two letters. Results come from the job source.",
    placesFailed:
      "Places could not load. Check the connection, then try again.",
    added: "Added",
    removePlace: (name: string) => `Remove ${name}`,
    noPlaces: "No places picked yet.",
    workMode: "Work mode",
    remote: "Remote",
    hybrid: "Hybrid",
    onsite: "On site",
    employersHeading: "Employers to skip",
    currentEmployer: "Current employer (always skipped)",
    currentEmployerPlaceholder: "Company name",
    anotherEmployer: "Another employer to skip",
    anotherEmployerPlaceholder: "Another employer to skip",
    stopSkipping: (name: string) => `Stop skipping ${name}`,
    liveCount: "Live count",
    counting: "Counting matching jobs",
    countFailed: "The count is not available right now.",
    matchOne: (count: number) =>
      `${String(count)} open job matches these preferences.`,
    matchMany: (count: number) =>
      `${String(count)} open jobs match these preferences.`,
    pickRole: "Pick at least one role.",
    timeZone: (zone: string) => `Time zone from this computer: ${zone}`,
    saveFailed: "Preferences were not saved. Try again.",
    saving: "Saving",
    saveContinue: "Save and continue",
    savePreferences: "Save preferences",
    preferencesHeading: "Preferences",
  },
  plan: {
    heading: "Your plan",
    intro:
      "The trial is included with your invitation. Weekly and Monthly are paid plans; both have the same daily cap.",
    current: (summary: string) => `You are on: ${summary}`,
    trialName: "Free trial",
    trialPrice: "$0",
    trialDetail: "3 applications in total · 10 a day",
    weekName: "Weekly",
    weekDetail: "50 applications a week · 10 a day",
    monthName: "Monthly",
    monthDetail: "250 applications a month · 10 a day",
    choose: (name: string, price: string) => `Choose ${name} · ${price}`,
    opening: "Opening Stripe in your browser",
    waiting:
      "Finish in your browser. This step moves on as soon as Stripe confirms the plan.",
    failed:
      "Stripe could not start the checkout. Nothing was charged; try again.",
    unavailable:
      "Billing is not set up on this server yet. Continue on the trial, or ask the owner for a plan.",
    continue: "Continue",
    saving: "Saving",
    saveFailed: "The step did not save. Try again.",
    portal: "Manage billing",
  },
  matches: {
    heading: "Your first matches",
    empty:
      "No open jobs match yet. Start anyway and the search keeps looking every 30 minutes.",
    previewFailed: "The preview did not load. Reload to try again.",
    startFailed: "Start did not go through. Try again.",
    start: "Start",
    starting: "Starting",
    score: (value: number) => `Score ${String(value)}`,
  },
  recovery: {
    title: "Keep a way back into your data",
    lede: "Save one encrypted copy of the key that opens this computer's data. If it is ever lost, this file and its passphrase are the only way back.",
    exportHeading: "Export recovery file",
    recoveryFileHeading: "Recovery file",
    body: "The key that opens your data lives in this computer's keychain. If it is ever lost, this file and its passphrase are the only way back. Store the file somewhere safe; we cannot recover it for you.",
    passphrase: "Passphrase",
    passphraseHelp: (count: number) => `At least ${String(count)} characters.`,
    confirm: "Type it again",
    mismatch: "The two passphrases do not match.",
    save: "Save recovery file",
    saving: "Saving",
    saved: (path: string) => `Saved to ${path}`,
    saveFailed: "The file was not saved. Try again.",
    finish: "Go to Review",
    keyMissingTitle: "We cannot open your data",
    keyMissingBody:
      "The key that unlocks this computer's data is missing or unreadable. Import your recovery file to get it back, or start fresh. Starting fresh keeps nothing that was stored.",
    importHeading: "Import recovery file",
    importFile: "Recovery file",
    importPassphrase: "Recovery passphrase",
    importing: "Importing",
    import: "Import recovery file",
    startFresh: "Start fresh",
    importFailed: "That file or passphrase did not open. Try again.",
    recovered: "Recovered. Reload the app to continue.",
  },
  updates: {
    bannerLabel: "Update",
    ready: (version: string) =>
      `Overture ${version} is ready. Restart to update.`,
    restartNow: "Restart now",
    later: "Later",
    restartBlocked:
      "An application is being submitted. Restart when it finishes.",
    installFailed: "The update could not be installed. Try again later.",
    aboutHeading: "About Overture",
    version: (version: string) => `Version ${version}`,
    checkNow: "Check for updates",
    checking: "Checking",
    lastChecked: (time: string) => `Last checked ${time}`,
    neverChecked: "Not checked yet.",
    upToDate: "Overture is up to date.",
    readyResult: (version: string) =>
      `Overture ${version} is downloaded. Restart to update.`,
    failedResult:
      "Could not check for updates. Overture will try again in six hours.",
    schedule:
      "Overture checks for updates about every six hours and installs them when you restart.",
    unavailable:
      "Updates are checked only in the installed app, not in development builds.",
  },
  settings: {
    heading: "Settings",
    sectionsLabel: "Settings sections",
    sectionPreferences: "Preferences",
    sectionDetails: "Your details",
    sectionLimits: "Limits",
    sectionAccount: "Account",
    sectionPhone: "Phone",
    sectionMail: "Mail",
    sectionBank: "Question bank",
    sectionRecovery: "Recovery",
    sectionDiagnostics: "Diagnostics",
    sectionAbout: "About",
    editRoles: "Edit roles",
    doneEditingRoles: "Done",
    limitsHeading: "Limits and keep-awake",
    dailyLimit: "Daily limit",
    dailyLimitHelp: "Stop after this many applications in a day.",
    dailyLimitToggle: "Turn on the daily limit",
    perDay: "Applications a day",
    planAllows: (max: number) => `Your plan allows up to ${String(max)}.`,
    scoreLimit: "AI scores a day",
    scoreLimitHelp:
      "Only this many new cards are scored each day. The rest stay in the queue, newest postings first. Scores only order the queue.",
    guessHeading: "Answers we may guess",
    guessBody:
      "Only these three may be guessed, and each guess is flagged on the card. Everything else is left for you.",
    guessHowDidYouHear: "How did you hear about us",
    guessPreferredName: "Preferred name",
    guessAge18Plus: "Are you 18 or older",
    keepAwake: "Keep this computer awake while it is plugged in",
    factsHeading: "Your details",
    factsIntro:
      "The facts every application uses. Change one here and every later answer uses the new value.",
    factsKeyDetails: "Key details",
    factsKeyDetailsNote: "The details every application asks for.",
    factsOther: "Other details",
    factsFromResume: "From your resume",
    factsTyped: "You typed this",
    factsNotSet: "Not set",
    factsEdit: "Edit",
    factsSave: "Save",
    factsCancel: "Cancel",
    factsSaveFailed: "That change was not saved. Try again.",
    factsLoadFailed: "Your details did not load. Reload to try again.",
    save: "Save settings",
    saving: "Saving",
    saveFailed: "Settings were not saved. Try again.",
    loadFailed: "Settings did not load.",
    accountHeading: "Account and plan",
    accountLoadFailed: "Your account did not load. Check the connection.",
    accountSignedOut: "You are not signed in on this computer.",
    signInAgain: "Sign in again",
    signOut: "Sign out",
    signOutFailed: "Signing out did not go through. Try again.",
    usedToday: (count: number) => `Used today ${String(count)}`,
    usedPeriod: (count: number, limit: number) =>
      ` · this period ${String(count)} of ${String(limit)}`,
    bankHeading: "Question bank",
    bankEmpty:
      "Nothing saved yet. Tick Remember on an answer on a review card and it appears here.",
    bankSave: "Save question bank",
    bankFailed: "The question bank was not saved.",
    bankLoadFailed: "The question bank did not load.",
    answerFor: (label: string) => `Answer for ${label}`,
    diagnosticsHeading: "Diagnostics bundle",
    diagnosticsBody:
      "A bundle for support. It never contains answers, resumes or contact details.",
    screenshots: "Include screenshots",
    screenshotsToggle: "Include screenshots in the diagnostics bundle",
    trace: "Include the browser trace",
    traceToggle: "Include the browser trace in the diagnostics bundle",
    exportBundle: "Export diagnostics",
    exporting: "Exporting",
    exportFailed: "The bundle was not exported.",
    prefsLoadFailed: "Preferences did not load.",
    mailHeading: "Verification mail",
    mailBody:
      "A Workday or SuccessFactors tenant sometimes mails a verification code while an application goes in. Connect your mailbox and Overture reads only that code.",
    mailHostLabel: "Mail server",
    mailHostHelp:
      "For example imap.gmail.com. Add :port only when your provider needs one.",
    mailUserLabel: "Mailbox address",
    mailUserHelp: "The address you sign in with.",
    mailPasswordLabel: "App password",
    mailPasswordHelp:
      "Not your normal password. Create an app password in your mail provider's security settings, then paste it here.",
    mailGuideHeading: "How to create an app password",
    mailGuideGmail:
      "Gmail: turn on 2-step verification, then Google Account, Security, App passwords and create one for Mail.",
    mailGuideOutlook:
      "Outlook: account security, Advanced security options, then App passwords.",
    mailGuideIcloud:
      "iCloud: appleid.apple.com, Sign-in and security, then App-specific passwords.",
    mailSave: "Connect mailbox",
    mailSaving: "Connecting",
    mailSaved: "Mailbox connected.",
    mailSaveFailed:
      "The mailbox was not saved. Check the server, the address and the app password.",
    mailTest: "Check connection",
    mailTesting: "Checking",
    mailDelete: "Disconnect mailbox",
    mailDeleteConfirm: "Yes, disconnect it",
    mailDeleteCancel: "Keep it connected",
    mailNotConnected: "No mailbox connected yet.",
    mailConnected: (host: string, user: string) =>
      `Connected to ${host} as ${user}.`,
    mailLoadFailed: "The mailbox setting did not load.",
    mailTestFailed: "The connection check did not run. Try again.",
    mailPasswordStored: "Saved encrypted. Overture never shows it again.",
  },
} as const;

/**
 * The sentence for a step label, read from one table so the stepper and the screen agree.
 * @param step One of the five onboarding step ids.
 * @returns The stepper label.
 */
export function stepLabel(step: keyof typeof copy.steps): string {
  return copy.steps[step].label;
}
