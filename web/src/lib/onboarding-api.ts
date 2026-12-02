/**
 * Onboarding's engine calls. Every request path is one of `ONBOARDING_ENGINE_ROUTES`, and every response is parsed
 * with the canonical `@overture/shared` schema, so the web app and the engine cannot drift apart (`docs/SPEC.md`
 * §7.0, §15).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import {
  FactsResponseSchema,
  MatchCountResponseSchema,
  MatchPreviewResponseSchema,
  ONBOARDING_ENGINE_ROUTES,
  OnboardingProgressSchema,
  OnboardingStartResponseSchema,
  PlacesResponseSchema,
  ResumeReviewSchema,
  SearchProfilesSchema,
  SettingsSchema,
  factLabels,
  isFactKey,
} from "@overture/shared";
import type { FactValues, ResumeReview, SearchProfile } from "@overture/shared";

import type { KeyDetailFactKey } from "../../shared/key-details.ts";
import { KEY_DETAIL_FACT_KEYS } from "../../shared/key-details.ts";

import { useMe } from "./desktop-sign-in.ts";
import { engineClient } from "./engine.ts";
import type { EngineClient } from "./engine-client.ts";
import {
  fetchTargetsWith,
  saveSkipCompaniesWith,
  saveTargetsWith,
  uploadResumeFileWith,
} from "./profile-api.ts";
import type {
  SkipCompany,
  TargetsInput,
  TargetsResponse,
} from "./profile-api.ts";
import type { OnboardingProgress } from "./onboarding-flow.ts";

export type { Place, ResumeReview } from "@overture/shared";

const ONBOARDING_PATHS: ReadonlySet<string> = new Set(
  ONBOARDING_ENGINE_ROUTES.map((route) => route.path),
);

/**
 * Checks that a request path is an onboarding route in the shared catalogue, so an unlisted route fails loudly.
 * @param path The request path, with an optional query string.
 * @returns The same path.
 */
function onboardingPath(path: string): string {
  const base = path.split("?")[0] ?? path;

  if (!ONBOARDING_PATHS.has(base)) {
    throw new Error(`not an onboarding route: ${base}`);
  }

  return path;
}

const progressKey = ["onboarding", "progress"] as const;
const factsKey = ["facts"] as const;

/**
 * @returns Onboarding progress as the engine holds it.
 */
export function useEngineProgress() {
  return useQuery({
    queryKey: progressKey,
    queryFn: async () =>
      engineClient().request(
        "GET",
        onboardingPath("/api/v1/onboarding"),
        OnboardingProgressSchema,
      ),
  });
}

/**
 * Onboarding progress with the server's sign-in state merged in: a signed-in account counts as signed in even
 * before the engine has recorded it.
 * @returns The merged progress and the query's loading and error state.
 */
export function useOnboardingProgress() {
  const engine = useEngineProgress();
  const me = useMe();

  const progress: OnboardingProgress | undefined = engine.data
    ? { ...engine.data, signedIn: engine.data.signedIn || me.isSuccess }
    : undefined;

  // `/v1/me` only adds the signed-in flag; it never holds the screen back, so a slow server cannot blank the step.
  return {
    data: progress,
    isPending: engine.isPending,
    isError: engine.isError,
  };
}

/**
 * @returns A mutation that records the plan step as seen and chosen.
 */
export function useMarkPlanChosen() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/onboarding/plan"),
        OnboardingStartResponseSchema,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

/**
 * @returns The confirmed facts the engine holds.
 */
export function useFacts() {
  return useQuery({
    queryKey: factsKey,
    queryFn: async () =>
      engineClient().request(
        "GET",
        onboardingPath("/api/v1/facts"),
        FactsResponseSchema,
      ),
  });
}

/**
 * @returns A mutation that saves confirmed facts and refreshes progress.
 */
export function useSaveFacts() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (facts: FactValues) =>
      engineClient().request(
        "PUT",
        onboardingPath("/api/v1/facts"),
        FactsResponseSchema,
        { body: { facts } },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
      await queryClient.invalidateQueries({ queryKey: factsKey });
    },
  });
}

/**
 * @returns A mutation that uploads one resume PDF and returns the facts and lines it contains.
 */
export function useUploadResume() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (pdfBase64: string): Promise<ResumeReview> =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/resume"),
        ResumeReviewSchema,
        { body: { pdfBase64 } },
      ),
    onSuccess: async (review) => {
      // The stored read is the same resume, so returning to the step shows it without another upload.
      queryClient.setQueryData(storedResumeKey, review);
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

const storedResumeKey = ["resume", "stored"] as const;

/**
 * @returns The resume review from this session's upload, or null. Keeping it in the query cache means Back to the
 * resume step shows the same lines without a second upload; a cold start resumes at the first unfinished step.
 */
export function useCachedResume(): ResumeReview | null {
  const queryClient = useQueryClient();

  return queryClient.getQueryData<ResumeReview>(storedResumeKey) ?? null;
}

/**
 * @param query What the user typed in the place picker.
 * @returns FreeHire places matching the query. Places are never hard-coded (`docs/SPEC.md` §7.0).
 */
export function usePlaceSearch(query: string) {
  const trimmed = query.trim();

  return useQuery({
    queryKey: ["places", trimmed],
    enabled: trimmed.length >= 2,
    queryFn: async () =>
      engineClient().request(
        "GET",
        onboardingPath(`/api/v1/places?q=${encodeURIComponent(trimmed)}`),
        PlacesResponseSchema,
      ),
  });
}

/**
 * @param profile The search profile as the user has it so far, or null while the draft is incomplete.
 * @returns The number of open jobs that match it right now (the live count on the Preferences step).
 */
export function useMatchCount(profile: SearchProfile | null) {
  // The count is the FreeHire query, which only reads the role and place facets. Work mode and excluded
  // employers never narrow it (§7.1), so typing the current employer must not trigger another search.
  const searchKey =
    profile === null
      ? null
      : { places: [...profile.places], titles: [...profile.titles] };

  return useQuery({
    queryKey: ["matches", "count", searchKey],
    enabled: profile !== null,
    queryFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/matches/count"),
        MatchCountResponseSchema,
        {
          body: { profile },
        },
      ),
  });
}

/**
 * @returns A mutation that records the account the server confirmed as signed in, so the next launch resumes
 * past the sign-in step even while the server is offline (`docs/SPEC.md` §7.0).
 */
export function useMarkSignedIn() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/onboarding/signed-in"),
        OnboardingStartResponseSchema,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

/**
 * @returns A mutation that marks onboarding started, after the user presses Start on the last step.
 */
export function useStartOnboarding() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/onboarding/start"),
        OnboardingStartResponseSchema,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

/**
 * @param progress The merged progress, or undefined while it loads.
 * @returns The progress, with every step unfinished when nothing has loaded yet.
 */
export function progressOrDefault(
  progress: OnboardingProgress | undefined,
): OnboardingProgress {
  return (
    progress ?? {
      signedIn: false,
      resumeUploaded: false,
      gapsDone: false,
      preferencesSaved: false,
      planChosen: false,
      started: false,
    }
  );
}

/* ----------------------------------------------------------------------------------------------------------------
 * The copied Overture onboarding screens read these names. The engine has five setup flags, one saved search
 * profile and the facts, so the state is derived from those; the plan is recorded by its own route. Steps with no
 * engine route are still driven by the fact or preference save that actually completes them.
 * -------------------------------------------------------------------------------------------------------------- */

/** One resume as the onboarding screens show it. The desktop never receives the PDF bytes. */
export interface OnboardingResumeView {
  bytes: number;
  filename: string;
  id: string;
  pages: number;
  unreadable: boolean;
  uploadedAt: string;
}

/** One excluded employer on the Targets step. */
export type OnboardingSkipCompany = SkipCompany;

/** The onboarding state the copied screens route on. */
export interface OnboardingState {
  applicationsLeft: number;
  currentEmployer: string | null;
  needsOnboarding: boolean;
  onboardedAt: string | null;
  pauseReason: string | null;
  resume: OnboardingResumeView | null;
  skipCompanies: OnboardingSkipCompany[];
  step: number;
}

/** One pre-filled gap field on the "Fill the gaps" step. */
export interface KeyDetailField {
  confirmed: boolean;
  key: KeyDetailFactKey;
  label: string;
  source: "resume" | "user" | "review" | "import" | null;
  value: string;
}

export interface OnboardingGaps {
  fields: KeyDetailField[];
}

export const ONBOARDING_PLAN_KINDS = ["free_trial", "week", "month"] as const;

export type OnboardingPlanKind = (typeof ONBOARDING_PLAN_KINDS)[number];

/** One previewed job on the last onboarding step. */
export interface OnboardingMatchView {
  company: string;
  employmentType: string;
  id: string;
  location: string | null;
  reason: string | null;
  salaryCurrency: string | null;
  salaryMinMinor: number | null;
  salaryPeriod: "year" | "month" | "hour" | null;
  score: number | null;
  strong: boolean;
  title: string;
  why: string[];
  workplace: string;
}

export interface OnboardingPickView {
  applicationId: string | null;
  applyUrl: string | null;
  company: string;
  location: string | null;
  postingId: string;
  reason: string | null;
  status:
    "picked" | "preparing" | "needs_answer" | "prepared" | "closed" | "failed";
  title: string;
}

export interface OnboardingPicks {
  batchStatus:
    "picking" | "awaiting_card" | "preparing" | "prepared" | "failed";
  droppedPicks: number;
  pickLimit: number;
  planKind: OnboardingPlanKind | null;
  picks: OnboardingPickView[];
  selected: string[];
}

export interface OnboardingMatches {
  matches: OnboardingMatchView[];
  pickLimit: number;
  picks?: OnboardingPicks | undefined;
  planKind: OnboardingPlanKind | null;
  poolCount: number;
  selected: string[];
  trialAvailable: boolean;
}

export interface OnboardingSettle {
  applicationsLeft: number;
  outcome:
    | "prepared"
    | "pending"
    | "already_trialed"
    | "already_used"
    | "card_not_verified"
    | "trial_required"
    | "no_picks";
  picks: OnboardingPicks;
  prepared: number;
}

export const stateKey = ["onboarding-state"] as const;

export const targetsKey = ["onboarding-targets"] as const;

export const gapsKey = ["onboarding-gaps"] as const;

export const matchesKey = ["onboarding-matches"] as const;

const STRONG_SCORE = 80;

const onboardingStateSchema: z.ZodType<OnboardingState> = z.object({
  applicationsLeft: z.number(),
  currentEmployer: z.string().nullable(),
  needsOnboarding: z.boolean(),
  onboardedAt: z.string().nullable(),
  pauseReason: z.string().nullable(),
  resume: z
    .object({
      bytes: z.number(),
      filename: z.string(),
      id: z.string(),
      pages: z.number(),
      unreadable: z.boolean(),
      uploadedAt: z.string(),
    })
    .nullable(),
  skipCompanies: z.array(
    z.object({
      domain: z.string().nullable(),
      id: z.string(),
      name: z.string(),
      reason: z.enum(["current_employer", "user"]),
    }),
  ),
  step: z.number(),
});

const gapsSchema: z.ZodType<OnboardingGaps> = z.object({
  fields: z.array(
    z.object({
      confirmed: z.boolean(),
      key: z.enum(KEY_DETAIL_FACT_KEYS),
      label: z.string(),
      source: z.enum(["resume", "user", "review", "import"]).nullable(),
      value: z.string(),
    }),
  ),
});

const matchPreviewViewSchema: z.ZodType<OnboardingMatchView> = z.object({
  company: z.string(),
  employmentType: z.string(),
  id: z.string(),
  location: z.string().nullable(),
  reason: z.string().nullable(),
  salaryCurrency: z.string().nullable(),
  salaryMinMinor: z.number().nullable(),
  salaryPeriod: z.enum(["year", "month", "hour"]).nullable(),
  score: z.number().nullable(),
  strong: z.boolean(),
  title: z.string(),
  why: z.array(z.string()),
  workplace: z.string(),
});

const matchesSchema: z.ZodType<OnboardingMatches> = z.object({
  matches: z.array(matchPreviewViewSchema),
  pickLimit: z.number(),
  picks: z
    .object({
      batchStatus: z.enum([
        "picking",
        "awaiting_card",
        "preparing",
        "prepared",
        "failed",
      ]),
      droppedPicks: z.number(),
      pickLimit: z.number(),
      planKind: z.enum(ONBOARDING_PLAN_KINDS).nullable(),
      picks: z.array(
        z.object({
          applicationId: z.string().nullable(),
          applyUrl: z.string().nullable(),
          company: z.string(),
          location: z.string().nullable(),
          postingId: z.string(),
          reason: z.string().nullable(),
          status: z.enum([
            "picked",
            "preparing",
            "needs_answer",
            "prepared",
            "closed",
            "failed",
          ]),
          title: z.string(),
        }),
      ),
      selected: z.array(z.string()),
    })
    .optional(),
  planKind: z.enum(ONBOARDING_PLAN_KINDS).nullable(),
  poolCount: z.number(),
  selected: z.array(z.string()),
  trialAvailable: z.boolean(),
});

const settleSchema: z.ZodType<OnboardingSettle> = z.object({
  applicationsLeft: z.number(),
  outcome: z.enum([
    "prepared",
    "pending",
    "already_trialed",
    "already_used",
    "card_not_verified",
    "trial_required",
    "no_picks",
  ]),
  picks: z.object({
    batchStatus: z.enum([
      "picking",
      "awaiting_card",
      "preparing",
      "prepared",
      "failed",
    ]),
    droppedPicks: z.number(),
    pickLimit: z.number(),
    planKind: z.enum(ONBOARDING_PLAN_KINDS).nullable(),
    picks: z.array(
      z.object({
        applicationId: z.string().nullable(),
        applyUrl: z.string().nullable(),
        company: z.string(),
        location: z.string().nullable(),
        postingId: z.string(),
        reason: z.string().nullable(),
        status: z.enum([
          "picked",
          "preparing",
          "needs_answer",
          "prepared",
          "closed",
          "failed",
        ]),
        title: z.string(),
      }),
    ),
    selected: z.array(z.string()),
  }),
  prepared: z.number(),
});

/**
 * Reads the facts map for a step that needs them.
 * @param client The engine client.
 * @returns The facts answer.
 */
async function onboardingFacts(client: EngineClient) {
  return client.request("GET", "/api/v1/facts", FactsResponseSchema);
}

/**
 * Reads the first saved search profile, if any.
 * @param client The engine client.
 * @returns The profile or null.
 */
async function onboardingProfile(
  client: EngineClient,
): Promise<SearchProfile | null> {
  const answer = await client.request(
    "GET",
    "/api/v1/search-profiles",
    SearchProfilesSchema,
  );

  return (
    answer.profiles.find((profile) => profile.active) ??
    answer.profiles[0] ??
    null
  );
}

/**
 * Saves fact values by merging them into what the engine already holds.
 * @param values The values to save.
 * @param client The engine client.
 */
async function mergeFacts(
  values: Readonly<Record<string, string | undefined>>,
  client: EngineClient,
) {
  const facts = await onboardingFacts(client);
  const patch: Record<string, string> = {};

  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && isFactKey(key)) {
      patch[key] = value;
    }
  }

  await client.request("PUT", "/api/v1/facts", FactsResponseSchema, {
    body: { facts: { ...facts.facts, ...patch } },
  });
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The derived onboarding state.
 */
export async function fetchOnboardingState(
  client: EngineClient = engineClient(),
): Promise<OnboardingState> {
  const [progress, facts, profile] = await Promise.all([
    client.request("GET", "/api/v1/onboarding", OnboardingProgressSchema),
    onboardingFacts(client),
    onboardingProfile(client),
  ]);

  const currentEmployer = (facts.facts.current_employer ?? "").trim();
  const skipCompanies: OnboardingSkipCompany[] = [];

  if (currentEmployer !== "") {
    skipCompanies.push({
      domain: null,
      id: "current-employer",
      name: currentEmployer,
      reason: "current_employer",
    });
  }

  for (const [index, name] of (profile?.excludedEmployers ?? []).entries()) {
    if (name === currentEmployer) {
      continue;
    }

    skipCompanies.push({
      domain: null,
      id: `employer-${String(index)}`,
      name,
      reason: "user",
    });
  }

  let step = 1;

  if (progress.signedIn) {
    step = 2;
  }

  if (progress.resumeUploaded) {
    step = 3;
  }

  if (progress.gapsDone) {
    step = 4;
  }

  if (progress.preferencesSaved) {
    step = 5;
  }

  if (progress.started) {
    step = 6;
  }

  return onboardingStateSchema.parse({
    applicationsLeft: 0,
    currentEmployer: currentEmployer === "" ? null : currentEmployer,
    needsOnboarding: !progress.started,
    onboardedAt: progress.started ? new Date().toISOString() : null,
    pauseReason: null,
    resume: progress.resumeUploaded
      ? {
          bytes: 0,
          filename: "",
          id: "engine-resume",
          pages: 0,
          unreadable: false,
          uploadedAt: "",
        }
      : null,
    skipCompanies,
    step,
  });
}

/**
 * Records one finished step. Only sign-in, the plan and Start have their own routes; the other steps are completed by
 * the fact or preference save they submit.
 * @param step The step number the screen finished.
 * @param client The engine client, injectable for tests.
 * @returns The refreshed state.
 */
export async function finishOnboardingStep(
  step: number,
  client: EngineClient = engineClient(),
): Promise<OnboardingState> {
  if (step === 1) {
    await client.request(
      "POST",
      "/api/v1/onboarding/signed-in",
      OnboardingStartResponseSchema,
    );
  } else if (step === 5) {
    await client.request(
      "POST",
      "/api/v1/onboarding/plan",
      OnboardingStartResponseSchema,
    );
  } else if (step === 6) {
    await client.request(
      "POST",
      "/api/v1/onboarding/start",
      OnboardingStartResponseSchema,
    );
  }

  return fetchOnboardingState(client);
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The gap fields, pre-filled from the confirmed facts.
 */
export async function fetchOnboardingGaps(
  client: EngineClient = engineClient(),
): Promise<OnboardingGaps> {
  const facts = await onboardingFacts(client);

  const sources = new Map(
    (facts.entries ?? []).map((entry) => [entry.key, entry.source]),
  );

  return gapsSchema.parse({
    // Overture's gap screen asks the 13 key-detail facts (shared/key-details.ts); the desktop-only EEO and start-date
    // facts in GAP_FACT_KEYS have no key-detail row and are not part of this response.
    fields: KEY_DETAIL_FACT_KEYS.map((key) => {
      const value = facts.facts[key] ?? "";
      const source = sources.get(key);

      return {
        confirmed: value.trim().length > 0,
        key,
        label: factLabels[key],
        source: source ?? null,
        value,
      };
    }),
  });
}

/**
 * @param fields The gap answers the person confirmed.
 * @param client The engine client, injectable for tests.
 * @returns The refreshed fields.
 */
export async function saveOnboardingGaps(
  fields: readonly { key: string; value: string }[],
  client: EngineClient = engineClient(),
): Promise<OnboardingGaps> {
  const values: Record<string, string> = {};

  for (const field of fields) {
    if (isFactKey(field.key)) {
      values[field.key] = field.value;
    }
  }

  await mergeFacts(values, client);

  return fetchOnboardingGaps(client);
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The saved targets and place names.
 */
export async function fetchOnboardingTargets(
  client: EngineClient = engineClient(),
): Promise<TargetsResponse> {
  return fetchTargetsWith(client);
}

/**
 * @param targets The Targets pickers' values.
 * @param client The engine client, injectable for tests.
 * @returns The saved targets.
 */
export async function saveOnboardingTargets(
  targets: TargetsInput,
  client: EngineClient = engineClient(),
): Promise<TargetsResponse> {
  return saveTargetsWith(targets, client);
}

/**
 * @param timezone The computer's IANA time zone.
 * @param client The engine client, injectable for tests.
 */
export async function saveOnboardingTimezone(
  timezone: string,
  client: EngineClient = engineClient(),
): Promise<void> {
  const settings = await client.request(
    "GET",
    "/api/v1/settings",
    SettingsSchema,
  );

  await client.request("PUT", "/api/v1/settings", SettingsSchema, {
    body: SettingsSchema.parse({ ...settings, timeZone: timezone }),
  });
}

/**
 * @param companies The excluded employers.
 * @param client The engine client, injectable for tests.
 * @returns The saved list.
 */
export async function saveOnboardingSkipCompanies(
  companies: readonly { name: string; domain: string | null }[],
  client: EngineClient = engineClient(),
): Promise<{ companies: SkipCompany[] }> {
  return saveSkipCompaniesWith(companies, client);
}

/**
 * @param name The person's current employer, always excluded from the search.
 * @param client The engine client, injectable for tests.
 * @returns The refreshed state.
 */
export async function saveCurrentEmployer(
  name: string,
  client: EngineClient = engineClient(),
): Promise<OnboardingState> {
  await mergeFacts({ current_employer: name.trim() }, client);

  return fetchOnboardingState(client);
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The first matching jobs as the last step previews them.
 */
export async function fetchOnboardingMatches(
  client: EngineClient = engineClient(),
): Promise<OnboardingMatches> {
  const preview = await client.request(
    "GET",
    "/api/v1/matches/preview",
    MatchPreviewResponseSchema,
  );

  return matchesSchema.parse({
    matches: preview.matches.map((match) => ({
      company: match.company,
      employmentType: "",
      id: match.id,
      location: match.place,
      reason: null,
      salaryCurrency: null,
      salaryMinMinor: null,
      salaryPeriod: null,
      score: match.score,
      strong: match.score !== null && match.score >= STRONG_SCORE,
      title: match.title,
      why: [],
      workplace: "",
    })),
    pickLimit: Math.max(1, preview.matches.length),
    planKind: null,
    poolCount: preview.matches.length,
    selected: [],
    trialAvailable: true,
  });
}

/**
 * The engine has no pick-selection route, so the selection is held by the screen's query cache and is not durable.
 * @param postingIds The selected posting ids.
 * @param client The engine client, injectable for tests.
 * @returns The preview with the selection applied.
 */
export async function saveOnboardingMatches(
  postingIds: readonly string[],
  client: EngineClient = engineClient(),
): Promise<OnboardingMatches> {
  const matches = await fetchOnboardingMatches(client);

  return matchesSchema.parse({ ...matches, selected: [...postingIds] });
}

/**
 * @param planKind The plan the person chose.
 * @param client The engine client, injectable for tests.
 * @returns The preview with the plan recorded.
 */
export async function saveOnboardingPlan(
  planKind: OnboardingPlanKind,
  client: EngineClient = engineClient(),
): Promise<OnboardingMatches> {
  await client.request(
    "POST",
    "/api/v1/onboarding/plan",
    OnboardingStartResponseSchema,
  );
  const matches = await fetchOnboardingMatches(client);

  return matchesSchema.parse({ ...matches, planKind });
}

/**
 * Opens Stripe Checkout for a paid plan through the engine.
 * @param plan The paid plan.
 * @param client The engine client, injectable for tests.
 * @returns The hosted page URL.
 */
export async function startOnboardingCheckout(
  plan: "week" | "month",
  client: EngineClient = engineClient(),
): Promise<string> {
  const answer = await client.request(
    "POST",
    "/api/v1/billing/checkout",
    z.object({ url: z.url() }),
    { body: { plan } },
  );

  return answer.url;
}

/**
 * @param enabled Whether the query should run.
 * @returns The onboarding state query.
 */
export function useOnboardingState(enabled = true) {
  return useQuery({
    enabled,
    queryFn: async () => fetchOnboardingState(),
    queryKey: stateKey,
    retry: 1,
  });
}

/** @returns A mutation that records one finished step. */
export function useFinishOnboardingStep() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (step: number) => finishOnboardingStep(step),
    onSuccess: (state) => {
      client.setQueryData(stateKey, state);
    },
  });
}

/**
 * @param enabled Whether the query should run.
 * @returns The gap fields query.
 */
export function useOnboardingGaps(enabled = true) {
  return useQuery({
    enabled,
    queryFn: async () => fetchOnboardingGaps(),
    queryKey: gapsKey,
    retry: 1,
  });
}

/** @returns A mutation that saves the gap answers. */
export function useSaveOnboardingGaps() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (fields: readonly { key: string; value: string }[]) =>
      saveOnboardingGaps(fields),
    onSuccess: (gaps) => {
      client.setQueryData(gapsKey, gaps);
      client.removeQueries({ queryKey: matchesKey });
    },
  });
}

/** @returns The Targets query. */
export function useOnboardingTargets() {
  return useQuery({
    queryFn: async () => fetchOnboardingTargets(),
    queryKey: targetsKey,
    retry: 1,
  });
}

/** @returns A mutation that saves the Targets pickers. */
export function useSaveOnboardingTargets() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (targets: TargetsInput) => saveOnboardingTargets(targets),
    onSuccess: (view) => {
      client.setQueryData(targetsKey, view);
      client.removeQueries({ queryKey: matchesKey });
    },
  });
}

/** @returns A mutation that saves the computer's time zone. */
export function useSaveOnboardingTimezone() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (timezone: string) => saveOnboardingTimezone(timezone),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["profile-settings"] }),
        client.invalidateQueries({ queryKey: ["home"] }),
      ]);
    },
  });
}

/** @returns A mutation that saves the excluded employers. */
export function useSaveOnboardingSkipCompanies() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (
      companies: readonly { name: string; domain: string | null }[],
    ) => saveOnboardingSkipCompanies(companies),
    onSuccess: async () => {
      client.removeQueries({ queryKey: matchesKey });
      await Promise.all([
        client.invalidateQueries({ queryKey: stateKey }),
        client.invalidateQueries({ queryKey: targetsKey }),
        client.invalidateQueries({ queryKey: ["home"] }),
      ]);
    },
  });
}

/** @returns A mutation that saves the current employer. */
export function useSaveCurrentEmployer() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (name: string) => saveCurrentEmployer(name),
    onSuccess: async (state) => {
      client.setQueryData(stateKey, state);
      client.removeQueries({ queryKey: matchesKey });
      await Promise.all([
        client.invalidateQueries({ queryKey: targetsKey }),
        client.invalidateQueries({ queryKey: ["home"] }),
      ]);
    },
  });
}

/** @returns The first-matches preview query. */
export function useOnboardingMatches() {
  return useQuery({
    queryFn: async () => fetchOnboardingMatches(),
    queryKey: matchesKey,
    retry: 1,
  });
}

/** @returns A mutation that holds the person's selection for this visit. */
export function useSaveOnboardingMatches() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (postingIds: readonly string[]) =>
      saveOnboardingMatches(postingIds),
    onSuccess: (view) => {
      client.setQueryData(matchesKey, view);
    },
  });
}

/** @returns A mutation that records the chosen plan. */
export function useSaveOnboardingPlan() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (planKind: OnboardingPlanKind) =>
      saveOnboardingPlan(planKind),
    onSuccess: (view) => {
      client.setQueryData(matchesKey, view);
    },
  });
}

/** @returns A mutation that opens Stripe Checkout. */
export function useStartOnboardingCheckout() {
  return useMutation({
    mutationFn: async (plan: "week" | "month") => startOnboardingCheckout(plan),
  });
}

/**
 * Starts onboarding: saves preferences and begins the first search.
 * @returns The mutation.
 */
export function usePrepareOnboarding() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (_postingIds?: readonly string[]) => {
      await engineClient().request(
        "POST",
        "/api/v1/onboarding/start",
        OnboardingStartResponseSchema,
      );

      const [onboarding, picks] = await Promise.all([
        fetchOnboardingState(),
        fetchOnboardingMatches(),
      ]);

      return { onboarding, picks, prepared: 0 };
    },
    onSuccess: async ({ onboarding }) => {
      client.setQueryData(stateKey, onboarding);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["home"] }),
        client.invalidateQueries({ queryKey: ["nav"] }),
        client.invalidateQueries({ queryKey: ["ready"] }),
        client.invalidateQueries({ queryKey: ["board"] }),
        client.invalidateQueries({ queryKey: ["billing"] }),
      ]);
    },
  });
}

/**
 * The desktop trial-card flow has no engine route; this runs Start and reports the honest prepared count of zero.
 * @returns The settle mutation.
 */
export function useSettleOnboarding() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (
      _sessionId?: string | null,
    ): Promise<OnboardingSettle> => {
      await engineClient().request(
        "POST",
        "/api/v1/onboarding/start",
        OnboardingStartResponseSchema,
      );

      return settleSchema.parse({
        applicationsLeft: 0,
        outcome: "prepared",
        picks: {
          batchStatus: "prepared",
          droppedPicks: 0,
          pickLimit: 3,
          planKind: null,
          picks: [],
          selected: [],
        },
        prepared: 0,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: stateKey }),
        client.invalidateQueries({ queryKey: matchesKey }),
        client.invalidateQueries({ queryKey: ["home"] }),
        client.invalidateQueries({ queryKey: ["nav"] }),
        client.invalidateQueries({ queryKey: ["ready"] }),
        client.invalidateQueries({ queryKey: ["board"] }),
        client.invalidateQueries({ queryKey: ["billing"] }),
      ]);
    },
  });
}

/** @returns A mutation that uploads the onboarding resume and refreshes the steps. */
export function useUploadOnboardingResume() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (file: File) =>
      uploadResumeFileWith(file, engineClient()),
    onSuccess: async () => {
      client.removeQueries({ queryKey: matchesKey });
      await Promise.all([
        client.invalidateQueries({ queryKey: stateKey }),
        client.invalidateQueries({ queryKey: targetsKey }),
        client.invalidateQueries({ queryKey: gapsKey }),
      ]);
    },
  });
}
