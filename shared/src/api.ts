/**
 * The HTTP and WebSocket contracts of every route in `docs/SPEC.md` §15, engine and server.
 *
 * These schemas are the one place a route's request and response types exist: the engine handlers, the web
 * client, the phone relay and the tests all infer from them, so no later package invents a shape.
 */

import { z } from "zod";

import { ATS_VALUES } from "./ats.ts";
import type { ApplicationState, NeedsYouReason } from "./state-machine.ts";
import { APPLICATION_STATES, NEEDS_YOU_REASONS } from "./state-machine.ts";

export const IdSchema = z.string().min(1).max(128);

export const IsoDateTimeSchema = z.iso.datetime({ offset: true });

export const ApplicationStateSchema = z.enum(APPLICATION_STATES);

export const NeedsYouReasonSchema = z.enum(NEEDS_YOU_REASONS);

export const AtsSchema = z.enum(ATS_VALUES);

export const AnswerSourceSchema = z.enum([
  "fact",
  "bank",
  "guess",
  "writing",
  "user",
]);

export const DocumentKindSchema = z.enum(["cover_letter", "why_us", "dossier"]);

/** One answer as shown on the review card and stored in `application_answers`. */
export const ApplicationAnswerSchema = z.object({
  fieldId: IdSchema,
  label: z.string().min(1),
  value: z.string(),
  source: AnswerSourceSchema,
  flagged: z.boolean(),
});

export type ApplicationAnswer = z.infer<typeof ApplicationAnswerSchema>;

/** One generated document; the body never leaves the desktop except inside an approved dossier. */
export const ApplicationDocumentSchema = z.object({
  kind: DocumentKindSchema,
  body: z.string(),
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
export const ApplicationDetailSchema = ApplicationSummarySchema.extend({
  applyUrl: z.string().min(1),
  approvedHash: z.string().nullable(),
  answers: z.array(ApplicationAnswerSchema),
  documents: z.array(ApplicationDocumentSchema),
  timeline: z.array(TimelineEventSchema),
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
    })),
    documents: application.documents.map((document) => ({
      kind: document.kind,
    })),
    timeline: application.timeline,
  };
}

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

/** `GET /api/v1/health`. */
export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string().min(1),
  uptimeSeconds: z.number().nonnegative(),
  database: z.enum(["ok", "locked", "error"]),
  browser: z.enum(["ready", "closed", "error"]),
  lastFreehirePollAt: IsoDateTimeSchema.nullable(),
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

/** The messages the Live view socket accepts from the shell (`§10.6`). */
export const LiveClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("take-over"), applicationId: IdSchema }),
  z.object({ type: z.literal("hand-back"), applicationId: IdSchema }),
  z.object({
    type: z.literal("pointer"),
    event: z.object({
      type: z.literal("pointer"),
      action: z.enum(["move", "down", "up", "click"]),
      x: z.number(),
      y: z.number(),
      button: z.enum(["left", "middle", "right"]).default("left"),
    }),
  }),
  z.object({
    type: z.literal("key"),
    event: z.object({
      type: z.literal("key"),
      action: z.enum(["press", "down", "up"]),
      key: z.string().min(1),
    }),
  }),
  z.object({
    type: z.literal("text"),
    event: z.object({ type: z.literal("text"), text: z.string() }),
  }),
  z.object({
    type: z.literal("scroll"),
    event: z.object({
      type: z.literal("scroll"),
      x: z.number(),
      y: z.number(),
      deltaX: z.number(),
      deltaY: z.number(),
    }),
  }),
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
 * Whether a value is a state, for values read back from the database or a request body.
 * @param value The candidate state.
 * @returns True for one of `APPLICATION_STATES`.
 */
export function isApplicationStateValue(
  value: string,
): value is ApplicationState {
  return APPLICATION_STATES.some((state) => state === value);
}

/**
 * Whether a value is a needs_you reason the card can show.
 * @param value The candidate reason.
 * @returns True for one of `NEEDS_YOU_REASONS`.
 */
export function isNeedsYouReasonValue(value: string): value is NeedsYouReason {
  return NEEDS_YOU_REASONS.some((reason) => reason === value);
}
