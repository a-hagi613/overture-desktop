/**
 * The HTTP and WebSocket contracts of every route in `docs/SPEC.md` §15, engine and server.
 *
 * These schemas are the one place a route's request and response types exist: the engine handlers, the web
 * client, the phone relay and the tests all infer from them, so no later package invents a shape.
 */

import { z } from "zod";

import { ATS_BUNDLE_VALUES, ATS_VALUES } from "./ats.ts";
import { PointerOrKeyEventSchema } from "./browser-driver.ts";
import { FACT_KEYS, FACT_SOURCE_VALUES } from "./facts.ts";
import { APPLICATION_STATES, NEEDS_YOU_REASONS } from "./state-machine.ts";

export { hashAnswers, sha256Hex } from "./answers-hash.ts";

export type { AnswerHashInput } from "./answers-hash.ts";

export const IdSchema = z.string().min(1).max(128);

export const IsoDateTimeSchema = z.iso.datetime({ offset: true });

export const ApplicationStateSchema = z.enum(APPLICATION_STATES);

export const NeedsYouReasonSchema = z.enum(NEEDS_YOU_REASONS);

export const AtsSchema = z.enum(ATS_VALUES);

/**
 * Where an answer's value came from. `blank` marks a required field the engine could not answer without guessing:
 * the card shows it empty and highlighted, and Approve stays disabled until the person fills it (`docs/SPEC.md` §8).
 */
export const AnswerSourceSchema = z.enum([
  "fact",
  "bank",
  "guess",
  "writing",
  "user",
  "blank",
]);

export const DocumentKindSchema = z.enum(["cover_letter", "why_us", "dossier"]);

/** One answer as shown on the review card and stored in `application_answers`. */
export const ApplicationAnswerSchema = z.object({
  fieldId: IdSchema,
  label: z.string().min(1),
  /** Empty for a `blank` required field the person still has to fill. */
  value: z.string(),
  source: AnswerSourceSchema,
  flagged: z.boolean(),
  /** Whether the form marks the field mandatory; absent means not required. */
  required: z.boolean().optional(),
  /** `file` for an upload field, so the card asks for a file instead of showing a text box. */
  fieldType: z.string().min(1).optional(),
});

export type ApplicationAnswer = z.infer<typeof ApplicationAnswerSchema>;

/** One sentence of a generated document and the resume lines that support it (§8 step 5). */
export const DocumentCitationSchema = z.object({
  sentence: z.string().min(1),
  resumeLineIds: z.array(IdSchema).min(1),
});

/** One generated document; the body never leaves the desktop except inside an approved dossier. */
export const ApplicationDocumentSchema = z.object({
  kind: DocumentKindSchema,
  body: z.string(),
  /** Every sentence's resume lines, kept so a card or dossier can show what the claim rests on. */
  citations: z.array(DocumentCitationSchema).optional(),
});

export type ApplicationDocument = z.infer<typeof ApplicationDocumentSchema>;

/** One row of an application's timeline, read from `events`. It never holds an answer value. */
export const TimelineEventSchema = z.object({
  id: IdSchema,
  at: IsoDateTimeSchema,
  kind: z.string().min(1),
  summary: z.string().nullable(),
});

export type TimelineEvent = z.infer<typeof TimelineEventSchema>;

/** An application as lists and the board show it. */
export const ApplicationSummarySchema = z.object({
  id: IdSchema,
  jobId: IdSchema,
  company: z.string().min(1),
  title: z.string().min(1),
  place: z.string().nullable(),
  ats: AtsSchema,
  state: ApplicationStateSchema,
  score: z.number().nullable(),
  needsYouReason: NeedsYouReasonSchema.nullable(),
  stateChangedAt: IsoDateTimeSchema,
  submittedAt: IsoDateTimeSchema.nullable(),
});

export type ApplicationSummary = z.infer<typeof ApplicationSummarySchema>;

/** One application on the review screen, with every answer and document the desktop holds. */
/** One knockout screen the posting states, as the card shows it (`docs/SPEC.md` §8 step 3, §9). */
export const ApplicationFlagSchema = z.object({
  kind: z.enum(["citizenship", "security_clearance", "relocation", "licence"]),
  reason: z.string().min(1),
  quote: z.string().min(1),
});

export type ApplicationFlag = z.infer<typeof ApplicationFlagSchema>;

/**
 * The additive account block on an application (`docs/design/workday-sf-accounts.md` §4.3).
 *
 * `state` tells the UI whether the job needs an account action (`none`), is being created (`creating`), needs the
 * person (`needs_person`), is ready (`ready`) or the tenant already has an account (`exists`). It carries the
 * employer and the account email, never the password or any page text.
 */
export const AccountBlockSchema = z.object({
  state: z.enum(["none", "creating", "needs_person", "ready", "exists"]),
  employer: z.string().min(1),
  email: z.string().min(1).nullable(),
  reason: NeedsYouReasonSchema.nullable().optional(),
});

export type AccountBlock = z.infer<typeof AccountBlockSchema>;

export const ApplicationDetailSchema = ApplicationSummarySchema.extend({
  applyUrl: z.string().min(1),
  approvedHash: z.string().nullable(),
  answers: z.array(ApplicationAnswerSchema),
  documents: z.array(ApplicationDocumentSchema),
  timeline: z.array(TimelineEventSchema),
  /** ⚠️ screens the prep scan found on the posting; absent on an older record. */
  flags: z.array(ApplicationFlagSchema).optional(),
  /** The Workday/SuccessFactors account state, absent for every other family and on an older record. */
  account: AccountBlockSchema.nullable().optional(),
});

export type ApplicationDetail = z.infer<typeof ApplicationDetailSchema>;

/** What the phone may see of an answer: the field, its label and flags, never the value. */
export const PhoneApplicationAnswerSchema = ApplicationAnswerSchema.omit({
  value: true,
});

/** What the phone may see of a document: its kind, never its body. */
export const PhoneApplicationDocumentSchema = ApplicationDocumentSchema.omit({
  body: true,
});

/** The phone's view of one application (`docs/SPEC.md` §15 phone allow-list). */
export const PhoneApplicationDetailSchema = ApplicationDetailSchema.omit({
  account: true,
  approvedHash: true,
  answers: true,
  documents: true,
}).extend({
  answers: z.array(PhoneApplicationAnswerSchema),
  documents: z.array(PhoneApplicationDocumentSchema),
});

export type PhoneApplicationDetail = z.infer<
  typeof PhoneApplicationDetailSchema
>;

/**
 * Strips everything the phone must not receive: every answer value and every document body, plus the
 * approved hash (a desktop-only approve token). Status, metadata and the timeline stay.
 * @param application The desktop's full application detail.
 * @returns The read-only phone view, safe to send through the relay.
 */
export function redactApplicationForPhone(
  application: ApplicationDetail,
): PhoneApplicationDetail {
  return {
    id: application.id,
    jobId: application.jobId,
    company: application.company,
    title: application.title,
    place: application.place,
    ats: application.ats,
    state: application.state,
    score: application.score,
    needsYouReason: application.needsYouReason,
    stateChangedAt: application.stateChangedAt,
    submittedAt: application.submittedAt,
    applyUrl: application.applyUrl,
    answers: application.answers.map((answer) => ({
      fieldId: answer.fieldId,
      label: answer.label,
      source: answer.source,
      flagged: answer.flagged,
      required: answer.required ?? false,
    })),
    documents: application.documents.map((document) => ({
      kind: document.kind,
    })),
    timeline: application.timeline,
  };
}

/**
 * `POST /api/v1/applications/:id/account`: the person clicked "Create account and read the form" for one job and
 * accepted the employer's candidate-account terms. The literal `consent` is the action's name; nothing the client
 * sends chooses the tenant, email or password (`docs/design/workday-sf-accounts.md` §4.3). `termsUrl` is optional
 * because the engine records the job's apply URL when the UI does not have a more specific terms link.
 */
export const AccountCreateRequestSchema = z.object({
  consent: z.literal("create-account"),
  acceptTerms: z.boolean().optional(),
  termsUrl: z.url().optional(),
});

export type AccountCreateRequest = z.infer<typeof AccountCreateRequestSchema>;

/** The `202` answer when the consent was claimed and the flow started. */
export const AccountCreateResponseSchema = z.object({
  state: z.literal("creating"),
});

export type AccountCreateResponse = z.infer<typeof AccountCreateResponseSchema>;

/** The numbers on Home and the phone's first screen. */
export const TodaySummarySchema = z.object({
  ready: z.number().int().nonnegative(),
  needsYou: z.number().int().nonnegative(),
  inProgress: z.number().int().nonnegative(),
  submittedToday: z.number().int().nonnegative(),
  confirmedToday: z.number().int().nonnegative(),
  usedToday: z.number().int().nonnegative(),
  dailyCap: z.number().int().positive().nullable(),
});

export type TodaySummary = z.infer<typeof TodaySummarySchema>;

/** The onboarding steps that gate sending (`§7.0`), in the order the engine resumes them. */
export const DASHBOARD_SETUP_STEPS = [
  "sign-in",
  "resume",
  "gaps",
  "preferences",
  "plan",
] as const;

export const DashboardSetupStepSchema = z.enum(DASHBOARD_SETUP_STEPS);

export type DashboardSetupStep = z.infer<typeof DashboardSetupStepSchema>;

/** Why the engine is not sending: setup is unfinished, or today's limit is spent. */
export const DASHBOARD_PAUSE_REASONS = ["setup", "daily_limit"] as const;

export const DashboardPauseReasonSchema = z.enum(DASHBOARD_PAUSE_REASONS);

export type DashboardPauseReason = z.infer<typeof DashboardPauseReasonSchema>;

/** One day of the Home chart, keyed by the person's own calendar day so the evening never lands on tomorrow. */
export const DashboardDayPointSchema = z.object({
  /** The local calendar day, `YYYY-MM-DD`. */
  day: z.iso.date(),
  confirmed: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
});

export type DashboardDayPoint = z.infer<typeof DashboardDayPointSchema>;

/** The three ranges the Home chart switches between (`§9`). */
export const DASHBOARD_RANGE_KEYS = ["7D", "30D", "90D"] as const;

export const DashboardRangeKeySchema = z.enum(DASHBOARD_RANGE_KEYS);

export type DashboardRangeKey = z.infer<typeof DashboardRangeKeySchema>;

/** One chart range: a local day for every day it covers, oldest first. */
export const DashboardRangeSchema = z.object({
  days: z.number().int().positive(),
  points: z.array(DashboardDayPointSchema),
});

export type DashboardRange = z.infer<typeof DashboardRangeSchema>;

/** `GET /api/v1/dashboard`: what Home shows before it lists cards (`§9`). */
export const DashboardResponseSchema = z.object({
  now: IsoDateTimeSchema,
  /** The zone the days are bucketed in, so the chart's labels match the greeting's clock. */
  timeZone: z.string().min(1),
  setup: z.object({
    /** True once every onboarding step is done, so a card can be prepared and sent. */
    readyToSend: z.boolean(),
    /** The steps still to finish, in onboarding order; empty when ready. */
    missing: z.array(DashboardSetupStepSchema),
  }),
  sending: z.object({
    running: z.boolean(),
    pauseReason: DashboardPauseReasonSchema.nullable(),
  }),
  today: z.object({
    sent: z.number().int().nonnegative(),
    confirmed: z.number().int().nonnegative(),
    ready: z.number().int().nonnegative(),
    needsYou: z.number().int().nonnegative(),
    inProgress: z.number().int().nonnegative(),
    /** The effective day cap; null when the limit is off. */
    dailyCap: z.number().int().positive().nullable(),
    /** How many may still be sent today; null when the limit is off. */
    remaining: z.number().int().nonnegative().nullable(),
  }),
  ranges: z.object({
    "7D": DashboardRangeSchema,
    "30D": DashboardRangeSchema,
    "90D": DashboardRangeSchema,
  }),
});

export type DashboardResponse = z.infer<typeof DashboardResponseSchema>;

/** The band the stored score falls in, using Overture's Strong · Good · Possible thresholds. */
export const MatchBandSchema = z.enum(["strong", "good", "possible"]);

export type MatchBand = z.infer<typeof MatchBandSchema>;

/** The adapter bundle a job's family belongs to (`§7.3`), used by the Matches family filter. */
export const MatchFamilySchema = z.enum(ATS_BUNDLE_VALUES);

export type MatchFamily = z.infer<typeof MatchFamilySchema>;

/** A job's state: its application's state, or `discovered` while no card exists. */
export const MatchStateSchema = z.union([
  ApplicationStateSchema,
  z.literal("discovered"),
]);

export type MatchState = z.infer<typeof MatchStateSchema>;

/** The four sub-scores the scorer adds up; the stored total may also carry the work-mode adjustment. */
export const MatchScoreBreakdownSchema = z.object({
  roleFit: z.number().int().min(0).max(40),
  skills: z.number().int().min(0).max(30),
  level: z.number().int().min(0).max(20),
  logistics: z.number().int().min(0).max(10),
});

export type MatchScoreBreakdown = z.infer<typeof MatchScoreBreakdownSchema>;

/** One row of the Matches table: a discovered job, or a job with the card prepared for it. */
export const MatchRowSchema = z.object({
  /** The job id; stable across the card's whole life. */
  id: IdSchema,
  applicationId: IdSchema.nullable(),
  company: z.string().min(1),
  title: z.string().min(1),
  location: z.string().nullable(),
  workMode: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  postedAt: IsoDateTimeSchema.nullable(),
  /** The employer's ATS family (`greenhouse`, `lever`, …). */
  ats: AtsSchema,
  family: MatchFamilySchema,
  /** The stored 0–100 score; null while the card is unscored or when no card exists yet. */
  score: z.number().int().min(0).max(100).nullable(),
  band: MatchBandSchema.nullable(),
  /** The four sub-scores behind the total, when the engine stored them. */
  breakdown: MatchScoreBreakdownSchema.nullable(),
  state: MatchStateSchema,
  stateChangedAt: IsoDateTimeSchema.nullable(),
});

export type MatchRow = z.infer<typeof MatchRowSchema>;

/** `GET /api/v1/matches` sorts: highest score, newest posting, or employer A–Z. */
export const MATCH_SORTS = ["score", "posted", "company"] as const;

export const MatchSortSchema = z.enum(MATCH_SORTS);

export type MatchSort = z.infer<typeof MatchSortSchema>;

/** `GET /api/v1/matches`: one cursor-paged screen of the Matches table. */
export const MatchesResponseSchema = z.object({
  items: z.array(MatchRowSchema),
  sort: MatchSortSchema,
  /** The opaque cursor for the next screen; null on the last one. */
  nextCursor: z.string().nullable(),
  /** Matching jobs across every screen, with the same filters applied. */
  total: z.number().int().nonnegative(),
});

export type MatchesResponse = z.infer<typeof MatchesResponseSchema>;

/**
 * `GET /api/v1/matches` query: server-side sort, filters and cursor paging. Every field is optional so the UI's
 * initial request is the plain `GET /api/v1/matches`.
 *
 * Sort directions are fixed so a cursor means one thing: `score` is highest first with unscored jobs last,
 * `posted` is newest posting first with undated jobs last, and `company` is employer A–Z. The job id breaks every
 * tie. A cursor belongs to the sort that produced it; reusing it with another sort is a 400, never a skipped row.
 */
export const MatchesQuerySchema = z.object({
  sort: MatchSortSchema.default("score"),
  family: MatchFamilySchema.optional(),
  workMode: z.enum(["remote", "hybrid", "onsite"]).optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  state: MatchStateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(1024).optional(),
});

export type MatchesQuery = z.infer<typeof MatchesQuerySchema>;

/** Why a posting was dropped (`§7.2`), the keys of `dropsByReason`. */
export const DropReasonSchema = z.enum([
  "unsupported_ats",
  "identity_failed",
  "duplicate",
  "other",
]);

/** One ATS's submission, confirmation and captcha counts on the Health screen (`§17`). */
export const AtsRateSchema = z.object({
  submitted: z.number().int().nonnegative(),
  confirmed: z.number().int().nonnegative(),
  captchas: z.number().int().nonnegative(),
});

/** The §17 metrics behind the Health screen; `HealthResponse.detail` carries them when the engine has them. */
export const HealthDetailSchema = z.object({
  jobsFound: z.number().int().nonnegative(),
  jobsDropped: z.number().int().nonnegative(),
  dropsByReason: z.partialRecord(
    DropReasonSchema,
    z.number().int().nonnegative(),
  ),
  queuesByState: z.partialRecord(
    ApplicationStateSchema,
    z.number().int().nonnegative(),
  ),
  atsRates: z.partialRecord(z.string(), AtsRateSchema),
  aiSpendMicros: z.number().int().nonnegative(),
  engineMemoryMb: z.number().nonnegative(),
  browserMemoryMb: z.number().nonnegative(),
  serverReachable: z.boolean(),
});

export type HealthDetail = z.infer<typeof HealthDetailSchema>;

/** `GET /api/v1/health`; `detail` is optional so an older engine body still parses. */
export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string().min(1),
  uptimeSeconds: z.number().nonnegative(),
  database: z.enum(["ok", "locked", "error"]),
  browser: z.enum(["ready", "closed", "error"]),
  lastFreehirePollAt: IsoDateTimeSchema.nullable(),
  /** Why AI work is paused, when it is; the Health screen says it plainly (`§11.3`, issue #65). */
  aiStatus: z.enum(["ok", "paused_budget", "paused_testing_cap"]).optional(),
  detail: HealthDetailSchema.optional(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** `POST /api/v1/applications/:id/approve`; the hash must match what the card showed (`§6`). */
export const ApproveRequestSchema = z.object({
  answersHash: z.string().min(16).max(256),
});

export type ApproveRequest = z.infer<typeof ApproveRequestSchema>;

/** `POST /api/v1/applications/:id/reject`. */
export const RejectRequestSchema = z.object({
  reason: z.string().max(500).optional(),
});

export type RejectRequest = z.infer<typeof RejectRequestSchema>;

/** One edited or newly filled answer from the card. */
export const AnswerEditSchema = z.object({
  fieldId: IdSchema,
  value: z.string(),
  /** "Remember" saves the answer to the question bank (`§8`). */
  remember: z.boolean().optional(),
});

/** `PATCH /api/v1/applications/:id/answers`. */
export const AnswersPatchRequestSchema = z.object({
  answers: z.array(AnswerEditSchema).min(1),
});

export type AnswersPatchRequest = z.infer<typeof AnswersPatchRequestSchema>;

/** How a `needs_you` card is resolved (`§6`); `resumed` returns it to its prior state. */
export const NeedsYouResolutionSchema = z.enum([
  "resumed",
  "rejected",
  "closed",
]);

/** `POST /api/v1/needs-you/:id/resolve`. */
export const NeedsYouResolveRequestSchema = z.object({
  resolution: NeedsYouResolutionSchema,
  /** The answer the user supplied for `missing_answer` or `new_question`. */
  value: z.string().optional(),
});

export type NeedsYouResolveRequest = z.infer<
  typeof NeedsYouResolveRequestSchema
>;

/** One search profile: exactly what FreeHire is asked (`§7.0`). No geography is ever hard-coded. */
export const SearchProfileSchema = z.object({
  id: IdSchema,
  titles: z.array(z.string().min(1)).min(1),
  /** FreeHire place ids: countries, regions and cities chosen in onboarding. */
  places: z.array(z.string().min(1)),
  workModes: z.array(z.enum(["remote", "hybrid", "onsite"])),
  excludedEmployers: z.array(z.string().min(1)),
  backfillDays: z.number().int().min(0).max(30),
  active: z.boolean(),
});

export type SearchProfile = z.infer<typeof SearchProfileSchema>;

export const SearchProfilesSchema = z.object({
  profiles: z.array(SearchProfileSchema),
});

/** The highest number of cards AI may score in one day (`§8` step 6, issue #65). */
export const MAX_SCORE_DAILY_LIMIT = 100;

/** Settings the desktop keeps in SQLite (`§9`, `§10.1`, `§8`). */
export const SettingsSchema = z.object({
  dailyLimitEnabled: z.boolean(),
  dailyLimit: z.number().int().positive().max(10),
  guessWhitelist: z.object({
    howDidYouHear: z.boolean(),
    preferredName: z.boolean(),
    age18Plus: z.boolean(),
  }),
  keepAwake: z.boolean(),
  /** How many ready cards the model may score per day; the rest stay unscored and in date order. */
  scoreDailyLimit: z
    .number()
    .int()
    .positive()
    .max(MAX_SCORE_DAILY_LIMIT)
    .default(10),
  timeZone: z.string().min(1),
});

export type Settings = z.infer<typeof SettingsSchema>;

/** One question-bank entry; `scope` is the country or currency for scoped facts (`§8`). */
export const QuestionBankEntrySchema = z.object({
  key: IdSchema,
  label: z.string().min(1),
  value: z.string(),
  scope: z.string().min(1).nullable(),
  source: z.enum(["fact", "bank", "user"]),
});

export const QuestionBankSchema = z.object({
  entries: z.array(QuestionBankEntrySchema),
});

export type QuestionBank = z.infer<typeof QuestionBankSchema>;

/** `POST /api/v1/diagnostics`: the user chooses what the redacted bundle contains (`§16`). */
export const DiagnosticsRequestSchema = z.object({
  includeScreenshots: z.boolean(),
  includeTrace: z.boolean(),
});

export type DiagnosticsRequest = z.infer<typeof DiagnosticsRequestSchema>;

/** One application inside the diagnostics bundle: ids, states and pseudonyms, never an answer value. */
export const DiagnosticsApplicationSchema = z.object({
  id: IdSchema,
  state: z.string().min(1),
  ats: z.string().min(1),
  company: z.string().min(1),
  title: z.string().min(1),
  place: z.string().min(1).nullable(),
  score: z.number().nullable(),
  answers: z.array(
    z.object({
      fieldId: IdSchema,
      label: z.string().min(1),
      source: z.string().min(1),
      flagged: z.boolean(),
    }),
  ),
  documents: z.array(z.object({ kind: z.string().min(1) })),
  timeline: z.array(
    z.object({
      at: z.string().min(1),
      kind: z.string().min(1),
      summary: z.string().nullable(),
    }),
  ),
});

/** The health counters as the diagnostics bundle embeds them. */
export const DiagnosticsHealthSchema = z.object({
  jobsFound: z.number().int().nonnegative(),
  jobsDropped: z.number().int().nonnegative(),
  dropsByReason: z.partialRecord(
    DropReasonSchema,
    z.number().int().nonnegative(),
  ),
  captchasByAts: z.partialRecord(z.string(), z.number().int().nonnegative()),
  /** Families whose form asked for a tenant session, so prep stopped without a card (issue #156). */
  signInRequiredByAts: z
    .partialRecord(z.string(), z.number().int().nonnegative())
    .optional(),
  startedAt: z.string().min(1),
  lastFreehirePollAt: z.string().min(1).nullable(),
});

/** `POST /api/v1/diagnostics`: the redacted bundle the engine returns (`§16`, `§17`). */
export const DiagnosticsResponseSchema = z.object({
  bundleId: z.string().min(1),
  createdAt: z.string().min(1),
  engine: z.object({
    version: z.string().min(1),
    timeZone: z.string().min(1),
    health: DiagnosticsHealthSchema,
    browser: z.string().min(1),
  }),
  settings: z.object({
    dailyLimitEnabled: z.boolean(),
    dailyLimit: z.number().int().positive(),
    keepAwake: z.boolean(),
    timeZone: z.string().min(1),
  }),
  applications: z.array(DiagnosticsApplicationSchema),
  removed: z.array(z.string().min(1)),
  pseudonyms: z.array(
    z.object({ value: z.string(), pseudonym: z.string().min(1) }),
  ),
  attachments: z.array(
    z.object({
      kind: z.string().min(1),
      bytes: z.number().int().nonnegative(),
      included: z.boolean(),
    }),
  ),
  logSample: z.array(
    z.object({
      at: z.string().min(1),
      level: z.string().min(1),
      event: z.string().min(1),
    }),
  ),
});

export type DiagnosticsResponse = z.infer<typeof DiagnosticsResponseSchema>;

/** Where a confirmed fact came from (`§8`); absent on an update means the user typed it. */
export const FactSourceSchema = z.enum(FACT_SOURCE_VALUES);

/** The facts the user has confirmed, by fact key; an absent key is unknown, never empty. */
export const FactsMapSchema = z.partialRecord(z.enum(FACT_KEYS), z.string());

export type FactsMap = z.infer<typeof FactsMapSchema>;

/** `GET /api/v1/onboarding`: which of the five steps the engine has recorded (`§7.0`). */
export const OnboardingProgressSchema = z.object({
  signedIn: z.boolean(),
  resumeUploaded: z.boolean(),
  gapsDone: z.boolean(),
  preferencesSaved: z.boolean(),
  planChosen: z.boolean(),
  started: z.boolean(),
});

export type OnboardingProgress = z.infer<typeof OnboardingProgressSchema>;

/** `GET /api/v1/facts` and the response to `PUT /api/v1/facts`. */
/** One confirmed fact with the place it came from, for the profile screen (`§7.0`, §8). */
export const FactEntrySchema = z.object({
  key: z.enum(FACT_KEYS),
  source: FactSourceSchema,
});

export type FactEntry = z.infer<typeof FactEntrySchema>;

/** `GET|PUT /api/v1/facts`: the confirmed facts, by key. `entries` carries where each came from. */
export const FactsResponseSchema = z.object({
  facts: FactsMapSchema,
  entries: z.array(FactEntrySchema).optional(),
});

/** `POST /api/v1/onboarding/start`: the engine accepted Start. */
export const OnboardingStartResponseSchema = z.object({ ok: z.literal(true) });

/** `PUT /api/v1/facts`: the confirmed facts, and where they came from when not typed. */
export const FactsUpdateRequestSchema = z.object({
  facts: FactsMapSchema,
  source: FactSourceSchema.optional(),
});

export type FactsUpdateRequest = z.infer<typeof FactsUpdateRequestSchema>;

/** `POST /api/v1/resume`: what the resume reader found and the numbered lines cover letters cite. */
export const ResumeReviewSchema = z.object({
  facts: FactsMapSchema,
  lines: z.array(z.string().min(1)),
  filename: z.string().min(1).optional(),
});

export type ResumeReview = z.infer<typeof ResumeReviewSchema>;

/** One FreeHire place: a country, region or city chosen in onboarding (`§7.0`). */
export const PlaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["country", "region", "city"]),
});

export type Place = z.infer<typeof PlaceSchema>;

/** `GET /api/v1/places?q=`: the places matching the user's query. */
export const PlacesResponseSchema = z.object({ places: z.array(PlaceSchema) });

/** One role-taxonomy category (`§7.0`). */
export const RoleCategorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

/** `GET /api/v1/roles`: the role taxonomy the picker shows. */
export const RolesResponseSchema = z.object({
  categories: z.array(RoleCategorySchema),
});

/** `POST /api/v1/matches/count`: how many open jobs a draft search profile matches right now. */
export const MatchCountRequestSchema = z.object({
  profile: SearchProfileSchema,
});

export const MatchCountResponseSchema = z.object({
  count: z.number().int().nonnegative(),
});

/** One job in the onboarding preview (`§7.0`). */
export const MatchPreviewItemSchema = z.object({
  id: IdSchema,
  title: z.string().min(1),
  company: z.string().min(1),
  place: z.string().nullable(),
  score: z.number().nullable(),
});

/** `GET /api/v1/matches/preview`: the first matching jobs, in order. */
export const MatchPreviewResponseSchema = z.object({
  matches: z.array(MatchPreviewItemSchema),
});

/** `GET /api/v1/recovery/status`: whether the database key is readable (`§14.1`). */
export const RecoveryStatusSchema = z.object({ keyPresent: z.boolean() });

/** `POST /api/v1/recovery/export`: the passphrase that encrypts the exported key. */
export const RecoveryExportRequestSchema = z.object({
  passphrase: z.string().min(12).max(1024),
});

/** Where the engine wrote the recovery file. */
export const RecoveryExportResponseSchema = z.object({
  path: z.string().min(1),
});

/** `POST /api/v1/recovery/import`: the recovery file (base64) and its passphrase. */
export const RecoveryImportRequestSchema = z.object({
  file: z.string().min(1).max(1_000_000),
  passphrase: z.string().min(12).max(1024),
});

/** The route catalogue of the engine, exactly `§15`. Tests assert this list, not a copy of it. */
export const ENGINE_ROUTES = [
  { method: "GET", path: "/api/v1/health" },
  { method: "GET", path: "/api/v1/today" },
  { method: "GET", path: "/api/v1/applications" },
  { method: "GET", path: "/api/v1/applications/:id" },
  { method: "POST", path: "/api/v1/applications/:id/approve" },
  { method: "POST", path: "/api/v1/applications/:id/reject" },
  { method: "PATCH", path: "/api/v1/applications/:id/answers" },
  { method: "POST", path: "/api/v1/needs-you/:id/resolve" },
  { method: "GET", path: "/api/v1/search-profiles" },
  { method: "PUT", path: "/api/v1/search-profiles" },
  { method: "GET", path: "/api/v1/settings" },
  { method: "PUT", path: "/api/v1/settings" },
  { method: "GET", path: "/api/v1/question-bank" },
  { method: "PUT", path: "/api/v1/question-bank" },
  { method: "POST", path: "/api/v1/diagnostics" },
  { method: "WS", path: "/api/v1/live" },
  { method: "WS", path: "/api/v1/events" },
] as const;

/**
 * The onboarding and recovery routes (`§7.0`, `§14.1`), kept separate so `ENGINE_ROUTES` stays exactly the 17
 * routes of `§15`. The web onboarding screens and the engine register these alongside it.
 */
export const ONBOARDING_ENGINE_ROUTES = [
  { method: "GET", path: "/api/v1/onboarding" },
  { method: "POST", path: "/api/v1/onboarding/signed-in" },
  { method: "POST", path: "/api/v1/onboarding/plan" },
  { method: "POST", path: "/api/v1/onboarding/start" },
  { method: "GET", path: "/api/v1/facts" },
  { method: "PUT", path: "/api/v1/facts" },
  { method: "POST", path: "/api/v1/resume" },
  { method: "GET", path: "/api/v1/places" },
  { method: "GET", path: "/api/v1/roles" },
  { method: "POST", path: "/api/v1/matches/count" },
  { method: "GET", path: "/api/v1/matches/preview" },
  { method: "GET", path: "/api/v1/recovery/status" },
  { method: "POST", path: "/api/v1/recovery/export" },
  { method: "POST", path: "/api/v1/recovery/import" },
] as const;

/**
 * The Home dashboard and the Matches list (`§9`, issue #203), kept beside the onboarding list so the engine and the
 * UI share one declaration. `GET /api/v1/matches/preview` stays in the onboarding list: it is the last onboarding
 * step, not the Matches screen.
 */
export const DASHBOARD_ENGINE_ROUTES = [
  { method: "GET", path: "/api/v1/dashboard" },
  { method: "GET", path: "/api/v1/matches" },
] as const;

/** `POST /api/v1/auth/sign-in` on the engine: the system browser was opened at this URL (`§11.1`). */
export const AuthSignInResponseSchema = z.object({
  ok: z.literal(true),
  url: z.url(),
});

/** `GET /api/v1/auth/server` on the engine: whether the account server answers at all (`§11.1`). */
export const AuthServerResponseSchema = z.object({ reachable: z.boolean() });

/** `POST /api/v1/auth/sign-out` on the engine: the device token was forgotten. */
export const AuthSignOutResponseSchema = z.object({ ok: z.literal(true) });

/**
 * The desktop sign-in routes (`§11.1`), kept beside the onboarding list so the engine and the UI share one
 * declaration. `GET /auth/callback` is not here: it is a browser navigation on the engine's loopback origin,
 * never an `/api/*` call, and it carries no bearer token.
 */
export const AUTH_ENGINE_ROUTES = [
  { method: "POST", path: "/api/v1/auth/sign-in" },
  { method: "POST", path: "/api/v1/auth/sign-out" },
  { method: "GET", path: "/api/v1/me" },
  { method: "GET", path: "/api/v1/auth/server" },
] as const;

/** The pairing state the desktop Settings screen shows (`§13`). The code is shown only when the phone has finished. */
export const PairingStatusResponseSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("none"), paired: z.boolean() }),
  z.object({ state: z.literal("waiting") }),
  z.object({ state: z.literal("confirm"), code: z.string().regex(/^\d{6}$/u) }),
  z.object({ state: z.literal("expired") }),
]);

/** The QR the desktop shows to start a pairing (`§13`). */
export const PairingStartResponseSchema = z.object({ qr: z.string().min(1) });

/** The six digits the person types back to keep a pairing (`§13`). */
export const PairingConfirmRequestSchema = z.object({
  code: z.string().regex(/^\d{6}$/u),
});

/**
 * The desktop pairing routes (`§13`): start, status, confirm and forget. They sit beside the auth list, so the engine
 * and the UI share one declaration.
 */
export const PAIRING_ENGINE_ROUTES = [
  { method: "GET", path: "/api/v1/pairing" },
  { method: "POST", path: "/api/v1/pairing/start" },
  { method: "POST", path: "/api/v1/pairing/confirm" },
  { method: "POST", path: "/api/v1/pairing/forget" },
] as const;

/**
 * The engine's billing proxy (`§11.2`): it opens Checkout and the Customer Portal in the system browser with
 * the device token, so the webview never sees a Stripe key or a token.
 */
export const BILLING_ENGINE_ROUTES = [
  { method: "GET", path: "/api/v1/billing" },
  { method: "POST", path: "/api/v1/billing/checkout" },
  { method: "POST", path: "/api/v1/billing/portal" },
] as const;

/** The messages the Live view socket accepts from the shell (`§10.6`). */
export const LiveClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("take-over"), applicationId: IdSchema }),
  z.object({ type: z.literal("hand-back"), applicationId: IdSchema }),
  z.object({ type: z.literal("input"), event: PointerOrKeyEventSchema }),
]);

export type LiveClientMessage = z.infer<typeof LiveClientMessageSchema>;

/** The messages the Live view socket sends: JPEG frames and mode changes only. */
export const LiveServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("frame"),
    jpeg: z.string().min(1),
    at: IsoDateTimeSchema,
  }),
  z.object({ type: z.literal("take-over"), applicationId: IdSchema }),
  z.object({ type: z.literal("hand-back"), applicationId: IdSchema }),
  z.object({
    type: z.literal("ended"),
    reason: z.enum(["done", "error", "closed"]),
  }),
]);

export type LiveServerMessage = z.infer<typeof LiveServerMessageSchema>;

/** The events socket: state changes for the board, never answer content (`§16`). */
export const EventStreamMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("application.state"),
    applicationId: IdSchema,
    from: ApplicationStateSchema,
    to: ApplicationStateSchema,
    at: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("needs_you"),
    applicationId: IdSchema,
    reason: NeedsYouReasonSchema,
    at: IsoDateTimeSchema,
  }),
  z.object({ type: z.literal("today"), summary: TodaySummarySchema }),
]);

export type EventStreamMessage = z.infer<typeof EventStreamMessageSchema>;

/** The phone's read-only allow-list (`§15`). Everything else is refused before a handler runs. */
export const PHONE_ALLOWED_REQUESTS = [
  "GET /api/v1/health",
  "GET /api/v1/today",
  "GET /api/v1/applications",
  "GET /api/v1/applications/:id",
] as const;

function normalizedPath(path: string): string[] {
  const withoutQuery = path.split("?")[0] ?? "";
  const withoutFragment = withoutQuery.split("#")[0] ?? "";

  return withoutFragment.split("/").filter((segment) => segment.length > 0);
}

function matchesAllowedRoute(
  method: string,
  path: string,
  allowed: string,
): boolean {
  const [allowedMethod, allowedPath] = allowed.split(" ");

  if (allowedMethod !== method || allowedPath === undefined) {
    return false;
  }

  const wanted = normalizedPath(allowedPath);
  const given = normalizedPath(path);

  if (wanted.length !== given.length) {
    return false;
  }

  for (const [index, segment] of wanted.entries()) {
    if (segment.startsWith(":")) {
      continue;
    }

    if (segment !== given[index]) {
      return false;
    }
  }

  return true;
}

/**
 * Whether the phone may make this request through the relay.
 * @param method The HTTP method.
 * @param path The request path, with or without a query string.
 * @returns True only for a `GET` on a `PHONE_ALLOWED_REQUESTS` route.
 */
export function isPhoneRequestAllowed(method: string, path: string): boolean {
  return PHONE_ALLOWED_REQUESTS.some((allowed) =>
    matchesAllowedRoute(method, path, allowed),
  );
}

/**
 * The user's mailbox (`§12`). The view carries the connection, never the app password: it is sealed at rest and
 * a screen or a diagnostics bundle only ever learns whether a mailbox is connected.
 */
export const MailAccountViewSchema = z.object({
  configured: z.boolean(),
  host: z.string().min(1).nullable(),
  user: z.string().min(1).nullable(),
});

export type MailAccountView = z.infer<typeof MailAccountViewSchema>;

/**
 * `PUT /api/v1/mail-account`: the mailbox a person connects. `host` may carry `:port` (default 993). `secure`
 * may only be `true`: IMAP over TLS is the only connection the engine opens, and a plaintext mailbox is refused.
 */
export const MailAccountUpdateSchema = z.object({
  host: z.string().min(1).max(255),
  user: z.string().min(3).max(320),
  appPassword: z.string().min(1).max(1024),
  secure: z.boolean().optional(),
});

export type MailAccountUpdate = z.infer<typeof MailAccountUpdateSchema>;

/** `POST /api/v1/mail-account/test`: one actionable sentence, or that the mailbox answered. */
export const MailAccountTestResultSchema = z.object({
  ok: z.boolean(),
  reason: z.string().min(1).max(300),
});

export type MailAccountTestResult = z.infer<typeof MailAccountTestResultSchema>;

/**
 * The mailbox routes (`§12`), kept separate from `ENGINE_ROUTES` like the onboarding routes. `§15` does not name
 * them yet; the wave-end documentation PR adds them (see the P13 pull requests).
 */
export const MAIL_ENGINE_ROUTES = [
  { method: "GET", path: "/api/v1/mail-account" },
  { method: "PUT", path: "/api/v1/mail-account" },
  { method: "DELETE", path: "/api/v1/mail-account" },
  { method: "POST", path: "/api/v1/mail-account/test" },
] as const;

/**
 * The Workday/SuccessFactors account action (`docs/design/workday-sf-accounts.md` §4.3), kept separate from
 * `ENGINE_ROUTES` like the mailbox routes. It is desktop-only: the phone allow-list never includes it.
 */
export const ACCOUNT_ENGINE_ROUTES = [
  { method: "POST", path: "/api/v1/applications/:id/account" },
] as const;
