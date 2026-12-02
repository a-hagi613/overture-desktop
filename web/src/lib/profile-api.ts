/**
 * Engine-backed Profile and Settings adapter (`docs/SPEC.md` §7.0, §9, §10.1).
 *
 * Targets are the one saved search profile, saved answers are the engine's facts plus question bank, and Settings is
 * read then written back as a merged SettingsSchema. The desktop never receives PDF bytes, so the resume record
 * carries the engine's uploaded flag with honest empty size and page numbers and the preview stays empty.
 */

import {
  FactsResponseSchema,
  MatchCountResponseSchema,
  OnboardingProgressSchema,
  QuestionBankSchema,
  ResumeReviewSchema,
  SearchProfileSchema,
  SearchProfilesSchema,
  SettingsSchema,
  describePlaceIds,
  factLabels,
  isFactKey,
  TIER_2_FACT_KEYS,
} from "@overture/shared";
import type {
  FactEntry,
  QuestionBank,
  SearchProfile,
  Settings,
} from "@overture/shared";
import { z } from "zod";

import type { EngineClient } from "./engine-client.ts";
import { engineClient } from "./engine.ts";

const QUESTION_FIELD_TYPES = [
  "text",
  "textarea",
  "select",
  "multiselect",
  "radio",
  "checkbox",
  "file",
  "date",
  "number",
  "email",
  "phone",
  "url",
] as const;

const placeSuggestionSchema = z.object({
  id: z.string(),
  label: z.string(),
  meta: z.string(),
  kind: z.enum([
    "country",
    "region",
    "metro",
    "city",
    "remote_country",
    "remote_continent",
    "remote_worldwide",
  ]),
});

export type PlaceSuggestion = z.infer<typeof placeSuggestionSchema>;

const targetsInputSchema = z.object({
  roles: z.array(z.string()),
  unresolvedRoles: z.array(z.string()),
  locations: z.array(z.string()),
  unresolvedLocations: z.array(z.string()),
});

export type TargetsInput = z.infer<typeof targetsInputSchema>;

const targetsResponseSchema = z.object({
  targets: targetsInputSchema,
  version: z.number(),
  matchedCount: z.number(),
  places: z.array(placeSuggestionSchema),
});

export type TargetsResponse = z.infer<typeof targetsResponseSchema>;

const matchCountSchema = z.object({ matchedCount: z.number() });

const skipCompanySchema = z.object({
  id: z.string(),
  name: z.string(),
  domain: z.string().nullable(),
  reason: z.enum(["current_employer", "user"]),
});

const skipCompaniesSchema = z.object({ companies: z.array(skipCompanySchema) });

export type SkipCompany = z.infer<typeof skipCompanySchema>;

const languagesSchema = z.object({ languages: z.array(z.string()) });

const strengthenFactSchema = z.object({
  key: z.string(),
  label: z.string(),
  prompt: z.string(),
  fieldType: z.enum(QUESTION_FIELD_TYPES),
  options: z.array(z.string()),
  unlocked: z.number(),
});

const strengthenSchema = z.object({
  facts: z.array(strengthenFactSchema),
  unlocks: z.number(),
});

export type StrengthenFact = z.infer<typeof strengthenFactSchema>;

export type StrengthenView = z.infer<typeof strengthenSchema>;

const profileSettingsSchema = z.object({
  languages: z.array(z.string()),
  timezone: z.string().nullable(),
  pendingTimezone: z.string().nullable(),
  pendingTimezoneAt: z.string().nullable(),
});

const resumeRecordSchema = z
  .object({
    bytes: z.number(),
    filename: z.string(),
    id: z.string(),
    isCurrent: z.boolean(),
    pages: z.number(),
    parsedWith: z.enum(["unpdf", "llm"]),
    sha256: z.string(),
    unreadable: z.boolean(),
    uploadedAt: z.string(),
  })
  .nullable();

export type ResumeRecordView = z.infer<typeof resumeRecordSchema>;

const factRecordSchema = z.object({
  key: z.string(),
  revision: z.number().optional(),
  scope: z.string(),
  source: z.string().optional(),
  value: z.string(),
});

export type FactRecordView = z.infer<typeof factRecordSchema>;

const factsResponseSchema = z.object({
  facts: z.array(factRecordSchema),
});

const portalResponseSchema = z.object({ url: z.string() });

const EMPTY_TARGETS: TargetsInput = {
  locations: [],
  roles: [],
  unresolvedLocations: [],
  unresolvedRoles: [],
};

/**
 * Reads the engine's one search profile.
 * @param client The engine client.
 * @returns The active profile, the first one, or null.
 */
async function currentProfile(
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
 * Writes the profile list back, replacing the profile with the same id.
 * @param profile The saved profile.
 * @param client The engine client.
 */
async function putProfile(profile: SearchProfile, client: EngineClient) {
  const answer = await client.request(
    "GET",
    "/api/v1/search-profiles",
    SearchProfilesSchema,
  );

  const profiles = answer.profiles.filter((entry) => entry.id !== profile.id);

  await client.request("PUT", "/api/v1/search-profiles", SearchProfilesSchema, {
    body: { profiles: [...profiles, profile] },
  });
}

/**
 * @param targets The pickers' values.
 * @param base The existing profile, when there is one.
 * @returns A valid search profile.
 */
function profileFromTargets(
  targets: TargetsInput,
  base: SearchProfile | null,
): SearchProfile {
  return SearchProfileSchema.parse({
    active: true,
    backfillDays: base?.backfillDays ?? 7,
    excludedEmployers: base?.excludedEmployers ?? [],
    id: base?.id ?? "default",
    places: targets.locations,
    titles: targets.roles,
    workModes: base?.workModes ?? [],
  });
}

/**
 * Reads Settings.
 * @param client The engine client.
 * @returns The stored settings.
 */
async function readSettings(client: EngineClient): Promise<Settings> {
  return client.request("GET", "/api/v1/settings", SettingsSchema);
}

/**
 * Merges a partial patch into Settings and writes the whole object back, as `PUT /api/v1/settings` requires.
 * @param patch The fields that changed.
 * @param client The engine client.
 * @returns The saved settings.
 */
async function mergeSettings(
  patch: Partial<Settings> & {
    guessWhitelist?: Partial<Settings["guessWhitelist"]>;
  },
  client: EngineClient,
): Promise<Settings> {
  const current = await readSettings(client);

  const merged = SettingsSchema.parse({
    ...current,
    ...patch,
    guessWhitelist: {
      ...current.guessWhitelist,
      ...patch.guessWhitelist,
    },
  });

  return client.request("PUT", "/api/v1/settings", SettingsSchema, {
    body: merged,
  });
}

/**
 * Reads the facts map and its sources.
 * @param client The engine client.
 * @returns The facts answer.
 */
async function readFacts(client: EngineClient) {
  return client.request("GET", "/api/v1/facts", FactsResponseSchema);
}

/**
 * Reads the question bank.
 * @param client The engine client.
 * @returns The bank answer.
 */
async function readBank(client: EngineClient) {
  return client.request("GET", "/api/v1/question-bank", QuestionBankSchema);
}

/**
 * The source words the profile chips understand.
 * @param source An engine fact source.
 * @returns `resume`, `review`, `import` or `user`.
 */
function factSourceOf(
  source: FactEntry["source"],
): "resume" | "user" | "review" | "import" {
  return source === "guess" ? "user" : source;
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The saved targets, with place names and the live matching count.
 */
export async function fetchTargetsWith(
  client: EngineClient,
): Promise<TargetsResponse> {
  const profile = await currentProfile(client);

  const targets: TargetsInput =
    profile === null
      ? EMPTY_TARGETS
      : {
          locations: [...profile.places],
          roles: [...profile.titles],
          unresolvedLocations: [],
          unresolvedRoles: [],
        };

  const matchedCount =
    profile === null || profile.titles.length === 0
      ? 0
      : (
          await client.request(
            "POST",
            "/api/v1/matches/count",
            MatchCountResponseSchema,
            { body: { profile } },
          )
        ).count;

  return targetsResponseSchema.parse({
    matchedCount,
    places: describePlaceIds(profile?.places ?? []),
    targets,
    version: 1,
  });
}

/**
 * @param targets The pickers' values.
 * @param client The engine client, injectable for tests.
 * @returns The saved targets.
 */
export async function saveTargetsWith(
  targets: TargetsInput,
  client: EngineClient,
): Promise<TargetsResponse> {
  const base = await currentProfile(client);

  if (targets.roles.length === 0) {
    throw new Error("Add at least one role before saving preferences.");
  }

  await putProfile(profileFromTargets(targets, base), client);

  return fetchTargetsWith(client);
}

/**
 * @param targets A draft the person is editing.
 * @param client The engine client, injectable for tests.
 * @returns The live count for that draft.
 */
export async function previewTargetsCount(
  targets: TargetsInput,
  client: EngineClient = engineClient(),
): Promise<{ matchedCount: number }> {
  if (targets.roles.length === 0) {
    return { matchedCount: 0 };
  }

  const base = await currentProfile(client);

  const answer = await client.request(
    "POST",
    "/api/v1/matches/count",
    MatchCountResponseSchema,
    { body: { profile: profileFromTargets(targets, base) } },
  );

  return matchCountSchema.parse({ matchedCount: answer.count });
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The excluded employers plus the current employer.
 */
export async function fetchSkipCompaniesWith(
  client: EngineClient,
): Promise<z.infer<typeof skipCompaniesSchema>> {
  const [profile, facts] = await Promise.all([
    currentProfile(client),
    readFacts(client),
  ]);

  const currentEmployer = (facts.facts.current_employer ?? "").trim();
  const companies: SkipCompany[] = [];

  if (currentEmployer !== "") {
    companies.push({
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

    companies.push({
      domain: null,
      id: `employer-${String(index)}`,
      name,
      reason: "user",
    });
  }

  return skipCompaniesSchema.parse({ companies });
}

/**
 * @param companies The user's excluded employers.
 * @param client The engine client, injectable for tests.
 * @returns The saved list.
 */
export async function saveSkipCompaniesWith(
  companies: readonly { name: string; domain: string | null }[],
  client: EngineClient,
): Promise<z.infer<typeof skipCompaniesSchema>> {
  const [profile, facts] = await Promise.all([
    currentProfile(client),
    readFacts(client),
  ]);

  const currentEmployer = (facts.facts.current_employer ?? "").trim();

  const names: string[] = [];

  for (const company of companies) {
    const name = company.name.trim();

    if (name.length > 0 && name !== currentEmployer) {
      names.push(name);
    }
  }

  if (profile === null) {
    throw new Error("Save a search profile before excluding employers.");
  }

  await putProfile(
    SearchProfileSchema.parse({
      ...profile,
      excludedEmployers: [...new Set(names)],
    }),
    client,
  );

  return fetchSkipCompaniesWith(client);
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The optional facts the profile can still add.
 */
export async function fetchStrengthenWith(
  client: EngineClient,
): Promise<StrengthenView> {
  const [facts, bank] = await Promise.all([
    readFacts(client),
    readBank(client),
  ]);

  const known = new Set([
    ...Object.keys(facts.facts),
    ...bank.entries.map((entry) => entry.key),
  ]);

  return strengthenSchema.parse({
    facts: TIER_2_FACT_KEYS.filter((key) => !known.has(key)).map((key) => ({
      fieldType: "text",
      key,
      label: factLabels[key],
      options: [],
      prompt: factLabels[key],
      unlocked: 0,
    })),
    unlocks: 0,
  });
}

/**
 * @param key The optional fact to save.
 * @param value The person's answer.
 * @param client The engine client, injectable for tests.
 * @returns The refreshed optional facts.
 */
export async function saveStrengthen(
  key: string,
  value: string,
  client: EngineClient = engineClient(),
): Promise<StrengthenView> {
  if (isFactKey(key)) {
    const facts = await readFacts(client);

    await client.request("PUT", "/api/v1/facts", FactsResponseSchema, {
      body: { facts: { ...facts.facts, [key]: value } },
    });
  } else {
    const bank = await readBank(client);

    const entry: QuestionBank["entries"][number] = {
      key,
      label: key.startsWith("q:") ? key.slice(2) : key,
      scope: null,
      source: "user",
      value,
    };

    await client.request("PUT", "/api/v1/question-bank", QuestionBankSchema, {
      body: {
        entries: [
          ...bank.entries.filter((existing) => existing.key !== key),
          entry,
        ],
      },
    });
  }

  return fetchStrengthenWith(client);
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The person's language codes.
 */
export async function fetchLanguages(
  client: EngineClient = engineClient(),
): Promise<z.infer<typeof languagesSchema>> {
  const facts = await readFacts(client);

  return languagesSchema.parse({
    languages: (facts.facts.languages ?? "")
      .split(",")
      .map((language) => language.trim().toLowerCase())
      .filter((language) => language.length > 0),
  });
}

/**
 * @param languages ISO language codes.
 * @param client The engine client, injectable for tests.
 * @returns The saved languages.
 */
export async function saveLanguages(
  languages: readonly string[],
  client: EngineClient = engineClient(),
): Promise<z.infer<typeof languagesSchema>> {
  const facts = await readFacts(client);

  await client.request("PUT", "/api/v1/facts", FactsResponseSchema, {
    body: { facts: { ...facts.facts, languages: languages.join(", ") } },
  });

  return languagesSchema.parse({ languages: [...languages] });
}

/**
 * @param client The engine client, injectable for tests.
 * @returns Languages and the engine's time zone.
 */
export async function fetchProfileSettingsWith(
  client: EngineClient,
): Promise<z.infer<typeof profileSettingsSchema>> {
  const [settings, languages] = await Promise.all([
    readSettings(client),
    fetchLanguages(client),
  ]);

  return profileSettingsSchema.parse({
    languages: languages.languages,
    pendingTimezone: null,
    pendingTimezoneAt: null,
    timezone: settings.timeZone,
  });
}

/**
 * @param input Languages and time zone from the Settings screen.
 * @param client The engine client, injectable for tests.
 * @returns The saved settings.
 */
export async function saveProfileSettingsWith(
  input: { languages: string[]; timezone: string },
  client: EngineClient,
): Promise<z.infer<typeof profileSettingsSchema>> {
  await Promise.all([
    mergeSettings({ timeZone: input.timezone }, client),
    saveLanguages(input.languages, client),
  ]);

  return fetchProfileSettingsWith(client);
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The uploaded resume's honest record, or null before an upload.
 */
export async function fetchCurrentResumeWith(
  client: EngineClient,
): Promise<ResumeRecordView> {
  const progress = await client.request(
    "GET",
    "/api/v1/onboarding",
    OnboardingProgressSchema,
  );

  if (!progress.resumeUploaded) {
    return null;
  }

  return {
    bytes: 0,
    filename: "",
    id: "engine-resume",
    isCurrent: true,
    pages: 0,
    parsedWith: "llm",
    sha256: "",
    unreadable: false,
    uploadedAt: "",
  };
}

/**
 * @param file The PDF the person picked.
 * @returns Its bytes as base64.
 */
async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }

  return btoa(binary);
}

/**
 * Uploads one resume PDF to the engine's reader.
 * @param file The PDF.
 * @param client The engine client, injectable for tests.
 * @returns The resume record the screen shows.
 */
export async function uploadResumeFileWith(
  file: File,
  client: EngineClient,
): Promise<ResumeRecordView> {
  const review = await client.request(
    "POST",
    "/api/v1/resume",
    ResumeReviewSchema,
    {
      body: { pdfBase64: await base64Of(file) },
    },
  );

  return {
    bytes: file.size,
    filename: review.filename ?? file.name,
    id: "engine-resume",
    isCurrent: true,
    pages: 0,
    parsedWith: "llm",
    sha256: "",
    unreadable: false,
    uploadedAt: new Date().toISOString(),
  };
}

/**
 * The desktop never receives the PDF bytes, so there is no file URL it can safely show.
 * @param _id The resume id.
 * @returns An empty string, which the preview treats as no file.
 */
export function resumeFileUrl(_id: string): string {
  return "";
}

/**
 * @param client The engine client, injectable for tests.
 * @returns The confirmed facts and saved answers in one list.
 */
export async function fetchProfileFactsWith(
  client: EngineClient,
): Promise<z.infer<typeof factsResponseSchema>> {
  const [facts, bank] = await Promise.all([
    readFacts(client),
    readBank(client),
  ]);

  const sources = new Map<string, FactEntry["source"]>(
    (facts.entries ?? []).map((entry) => [entry.key, entry.source]),
  );

  const rows: FactRecordView[] = Object.entries(facts.facts).map(
    ([key, value]) => {
      const source = sources.get(key);

      return source === undefined
        ? { key, scope: "", value }
        : { key, scope: "", source: factSourceOf(source), value };
    },
  );

  for (const entry of bank.entries) {
    rows.push({
      key: entry.key,
      scope: entry.scope ?? "",
      source: entry.source,
      value: entry.value,
    });
  }

  return factsResponseSchema.parse({ facts: rows });
}

/**
 * Saves edited rows. Known fact keys go to facts; saved questions go to the question bank. Both writes merge into
 * what the engine already holds, so editing one row never deletes another.
 * @param rows The edited rows.
 * @param client The engine client, injectable for tests.
 * @returns The refreshed rows.
 */
export async function saveProfileFactsWith(
  rows: readonly { key: string; scope?: string; value: string }[],
  client: EngineClient,
): Promise<z.infer<typeof factsResponseSchema>> {
  const [facts, bank] = await Promise.all([
    readFacts(client),
    readBank(client),
  ]);

  const factPatch: Record<string, string> = {};
  const bankEntries = [...bank.entries];

  for (const row of rows) {
    if (isFactKey(row.key)) {
      factPatch[row.key] = row.value;

      continue;
    }

    const index = bankEntries.findIndex((entry) => entry.key === row.key);

    const entry: QuestionBank["entries"][number] = {
      key: row.key,
      label: row.key.startsWith("q:") ? row.key.slice(2) : row.key,
      scope: row.scope === undefined || row.scope === "" ? null : row.scope,
      source: "user",
      value: row.value,
    };

    if (index === -1) {
      bankEntries.push(entry);
    } else {
      bankEntries[index] = entry;
    }
  }

  if (Object.keys(factPatch).length > 0) {
    await client.request("PUT", "/api/v1/facts", FactsResponseSchema, {
      body: { facts: { ...facts.facts, ...factPatch } },
    });
  }

  if (
    bankEntries.length !== bank.entries.length ||
    rows.some((row) => !isFactKey(row.key))
  ) {
    await client.request("PUT", "/api/v1/question-bank", QuestionBankSchema, {
      body: { entries: bankEntries },
    });
  }

  return fetchProfileFactsWith(client);
}

/**
 * Opens the Stripe Customer Portal in the system browser through the engine.
 * @param client The engine client, injectable for tests.
 * @returns The hosted page URL.
 */
export async function createBillingPortalSession(
  client: EngineClient = engineClient(),
): Promise<z.infer<typeof portalResponseSchema>> {
  return client.request("POST", "/api/v1/billing/portal", portalResponseSchema);
}

/** @returns The saved targets and place names. */
export async function fetchTargets(): Promise<TargetsResponse> {
  return fetchTargetsWith(engineClient());
}

/**
 * @param targets The pickers' values.
 * @returns The saved targets.
 */
export async function saveTargets(
  targets: TargetsInput,
): Promise<TargetsResponse> {
  return saveTargetsWith(targets, engineClient());
}

/** @returns The excluded employers plus the current employer. */
export async function fetchSkipCompanies(): Promise<
  z.infer<typeof skipCompaniesSchema>
> {
  return fetchSkipCompaniesWith(engineClient());
}

/**
 * @param companies The user's excluded employers.
 * @returns The saved list.
 */
export async function saveSkipCompanies(
  companies: readonly { name: string; domain: string | null }[],
): Promise<z.infer<typeof skipCompaniesSchema>> {
  return saveSkipCompaniesWith(companies, engineClient());
}

/** @returns The optional facts the profile can still add. */
export async function fetchStrengthen(): Promise<StrengthenView> {
  return fetchStrengthenWith(engineClient());
}

/** @returns Languages and the engine's time zone. */
export async function fetchProfileSettings(): Promise<
  z.infer<typeof profileSettingsSchema>
> {
  return fetchProfileSettingsWith(engineClient());
}

/**
 * @param input Languages and time zone from the Settings screen.
 * @returns The saved settings.
 */
export async function saveProfileSettings(input: {
  languages: string[];
  timezone: string;
}): Promise<z.infer<typeof profileSettingsSchema>> {
  return saveProfileSettingsWith(input, engineClient());
}

/** @returns The uploaded resume's honest record, or null before an upload. */
export async function fetchCurrentResume(): Promise<ResumeRecordView> {
  return fetchCurrentResumeWith(engineClient());
}

/**
 * @param file The PDF the person picked.
 * @returns The resume record the screen shows.
 */
export async function uploadResumeFile(file: File): Promise<ResumeRecordView> {
  return uploadResumeFileWith(file, engineClient());
}

/** @returns The confirmed facts and saved answers in one list. */
export async function fetchProfileFacts(): Promise<
  z.infer<typeof factsResponseSchema>
> {
  return fetchProfileFactsWith(engineClient());
}

/**
 * @param rows The edited rows.
 * @returns The refreshed rows.
 */
export async function saveProfileFacts(
  rows: readonly { key: string; scope?: string; value: string }[],
): Promise<z.infer<typeof factsResponseSchema>> {
  return saveProfileFactsWith(rows, engineClient());
}
