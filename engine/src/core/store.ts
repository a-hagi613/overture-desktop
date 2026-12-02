/**
 * The small read/write models behind Settings, search profiles, the question bank and Today (`§15`, §17).
 *
 * Settings and search profiles are JSON rows; the question bank is the encrypted `facts` table. Today's numbers
 * are counted from `applications` with the user's own time zone, so "submitted today" means today where the user
 * lives, not today in UTC.
 */

import { eq } from "drizzle-orm";
import { z } from "zod";

import {
  QuestionBankSchema,
  SearchProfileSchema,
  SearchProfilesSchema,
  SettingsSchema,
  TodaySummarySchema,
} from "@overture/shared/api";
import {
  applications,
  searchProfiles,
  settings as settingsTable,
} from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { Clock } from "./clock.ts";
import { readQuestionBank, writeQuestionBank } from "./facts.ts";
import { calendarDayKey } from "./pacing.ts";

type QuestionBank = z.output<typeof QuestionBankSchema>;

type SearchProfile = z.output<typeof SearchProfileSchema>;

type Settings = z.output<typeof SettingsSchema>;

type TodaySummary = z.output<typeof TodaySummarySchema>;

/** The key the one Settings row is stored under. */
export const SETTINGS_KEY = "app.settings";

/** The collaborators the store needs. */
export interface StoreDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
  /** The machine's time zone, used before Settings has recorded one. */
  timeZone: string;
}

/** The read/write surface the settings, profiles, question-bank and today routes share. */
export interface EngineStore {
  getSettings: () => Settings;
  putSettings: (settings: Settings) => Settings;
  getSearchProfiles: () => SearchProfile[];
  putSearchProfiles: (profiles: readonly SearchProfile[]) => SearchProfile[];
  getQuestionBank: () => QuestionBank;
  putQuestionBank: (bank: QuestionBank) => QuestionBank;
  today: () => TodaySummary;
}

/**
 * The default Settings for a fresh profile (`§9`, §10.1).
 * @param timeZone The machine's current time zone.
 * @returns The defaults.
 */
export function defaultSettings(timeZone: string): Settings {
  return {
    dailyLimitEnabled: true,
    dailyLimit: 10,
    guessWhitelist: {
      howDidYouHear: true,
      preferredName: true,
      age18Plus: true,
    },
    keepAwake: true,
    scoreDailyLimit: 10,
    timeZone,
  };
}

/**
 * The `places` column holds the place ids plus the two profile fields the shared §14.1 table does not list, as
 * one JSON object. Keeping them here means the desktop schema stays exactly the 16 tables P0 defined.
 */
const StoredPlacesSchema = z.object({
  places: z.array(z.string()),
  workModes: z.array(z.enum(["remote", "hybrid", "onsite"])),
  excludedEmployers: z.array(z.string()),
});

type StoredPlaces = z.infer<typeof StoredPlacesSchema>;

function encodePlaces(profile: SearchProfile): string {
  const stored: StoredPlaces = {
    places: profile.places,
    workModes: profile.workModes,
    excludedEmployers: profile.excludedEmployers,
  };

  return JSON.stringify(stored);
}

function decodePlaces(text: string): StoredPlaces {
  try {
    return StoredPlacesSchema.parse(JSON.parse(text));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return decodeLegacyPlaces(text);
    }

    throw error;
  }
}

function decodeLegacyPlaces(text: string): StoredPlaces {
  try {
    return {
      places: z.array(z.string()).parse(JSON.parse(text)),
      workModes: [],
      excludedEmployers: [],
    };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return { places: [], workModes: [], excludedEmployers: [] };
    }

    throw error;
  }
}

function decodeTitles(text: string): string[] {
  try {
    return z.array(z.string()).parse(JSON.parse(text));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return [];
    }

    throw error;
  }
}

/**
 * Builds the store.
 * @param dependencies The database, vault, clock and machine time zone.
 * @returns The store.
 */
export function createStore(dependencies: StoreDependencies): EngineStore {
  const settingsDependencies = {
    database: dependencies.database,
    vault: dependencies.vault,
    clock: dependencies.clock,
  };

  const getSettings = (): Settings => {
    const row = dependencies.database.db
      .select()
      .from(settingsTable)
      .where(eq(settingsTable.key, SETTINGS_KEY))
      .get();

    if (row === undefined) {
      return defaultSettings(dependencies.timeZone);
    }

    try {
      return SettingsSchema.parse(JSON.parse(row.value));
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError) {
        return defaultSettings(dependencies.timeZone);
      }

      throw error;
    }
  };

  const putSettings = (settings: Settings): Settings => {
    const parsed = SettingsSchema.parse(settings);

    dependencies.database.db
      .insert(settingsTable)
      .values({
        key: SETTINGS_KEY,
        value: JSON.stringify(parsed),
        updatedAt: dependencies.clock.now().toISOString(),
      })
      .onConflictDoUpdate({
        target: settingsTable.key,
        set: {
          value: JSON.stringify(parsed),
          updatedAt: dependencies.clock.now().toISOString(),
        },
      })
      .run();

    return parsed;
  };

  const getSearchProfiles = (): SearchProfile[] => {
    const rows = dependencies.database.db.select().from(searchProfiles).all();

    return rows.map((row) => {
      const stored = decodePlaces(row.places);

      return SearchProfileSchema.parse({
        id: row.id,
        titles: decodeTitles(row.titles),
        places: stored.places,
        workModes: stored.workModes,
        excludedEmployers: stored.excludedEmployers,
        backfillDays: row.backfillDays,
        active: row.active,
      });
    });
  };

  const putSearchProfiles = (
    profiles: readonly SearchProfile[],
  ): SearchProfile[] => {
    const parsed = SearchProfilesSchema.parse({ profiles });
    const wanted = new Set(parsed.profiles.map((profile) => profile.id));
    const now = dependencies.clock.now().toISOString();

    dependencies.database.sqlite.transaction(() => {
      for (const row of dependencies.database.db
        .select()
        .from(searchProfiles)
        .all()) {
        if (!wanted.has(row.id)) {
          dependencies.database.db
            .delete(searchProfiles)
            .where(eq(searchProfiles.id, row.id))
            .run();
        }
      }

      for (const profile of parsed.profiles) {
        dependencies.database.db
          .insert(searchProfiles)
          .values({
            id: profile.id,
            titles: JSON.stringify(profile.titles),
            places: encodePlaces(profile),
            backfillDays: profile.backfillDays,
            active: profile.active,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: searchProfiles.id,
            set: {
              titles: JSON.stringify(profile.titles),
              places: encodePlaces(profile),
              backfillDays: profile.backfillDays,
              active: profile.active,
              updatedAt: now,
            },
          })
          .run();
      }
    })();

    return getSearchProfiles();
  };

  const today = (): TodaySummary => {
    const settings = getSettings();
    const now = dependencies.clock.now();
    const todayKey = calendarDayKey(now, settings.timeZone);
    const rows = dependencies.database.db.select().from(applications).all();

    let ready = 0;
    let needsYou = 0;
    let inProgress = 0;
    let submittedToday = 0;
    let confirmedToday = 0;

    for (const row of rows) {
      if (row.state === "ready") {
        ready += 1;
      } else if (row.state === "needs_you") {
        needsYou += 1;
      } else if (
        row.state === "approved" ||
        row.state === "queued" ||
        row.state === "filling" ||
        row.state === "verifying" ||
        row.state === "submitting"
      ) {
        inProgress += 1;
      }

      if (
        row.submittedAt !== null &&
        calendarDayKey(new Date(row.submittedAt), settings.timeZone) ===
          todayKey
      ) {
        submittedToday += 1;
      }

      if (
        row.state === "confirmed" &&
        calendarDayKey(new Date(row.stateChangedAt), settings.timeZone) ===
          todayKey
      ) {
        confirmedToday += 1;
      }
    }

    return TodaySummarySchema.parse({
      ready,
      needsYou,
      inProgress,
      submittedToday,
      confirmedToday,
      usedToday: submittedToday,
      dailyCap: settings.dailyLimitEnabled ? settings.dailyLimit : null,
    });
  };

  return {
    getSettings,
    putSettings,
    getSearchProfiles,
    putSearchProfiles,
    getQuestionBank: () =>
      QuestionBankSchema.parse(readQuestionBank(settingsDependencies)),
    putQuestionBank: (bank) =>
      writeQuestionBank(settingsDependencies, QuestionBankSchema.parse(bank)),
    today,
  };
}
