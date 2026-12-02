/**
 * `@overture/engine` — the Bun process that does all the work on the user's computer (`docs/SPEC.md` §4.1).
 *
 * The Tauri shell spawns this file, writes one JSON handshake to stdin (port, API token, database key, database
 * path) and kills it on exit. Startup opens and migrates the database, applies the §6 crash recovery, starts the
 * loopback API and the scheduler, and watches the shell's process id so a shell crash cannot leave an orphan.
 */

import { dirname, join } from "node:path";

import { startParentWatchdog } from "./core/watchdog.ts";
import { createApplicationService } from "./core/applications.ts";
import { systemClock } from "./core/clock.ts";
import { createEventBus } from "./core/event-bus.ts";
import { createPacingService } from "./core/pacing.ts";
import { pruneUnmatchedJobs } from "./core/preference-prune.ts";
import { createScheduler } from "./core/scheduler.ts";
import { createServices } from "./core/services.ts";
import { createStore } from "./core/store.ts";
import { createMailAccountStore } from "./mail/account.ts";
import { testMailboxConnection } from "./mail/connection-test.ts";
import { createMailService, openMailboxSession } from "./mail/service.ts";
import { createAtsAccountStore } from "./ats/accounts/store.ts";
import { createTenantAccountService } from "./ats/accounts/service.ts";
import {
  createPlaywrightAccountBrowser,
  createAccountPage,
} from "./ats/accounts/browser.ts";
import { readFacts } from "./api/onboarding.ts";
import { createEngineSourceService } from "./sources/engine-source-service.ts";
import { createFreehireJobSource } from "./sources/freehire-client.ts";
import { createCityLookup } from "./sources/place-catalog.ts";
import {
  liveMatchCount,
  preferencesFor,
  previewMatches,
} from "./sources/preferences.ts";
import type { SearchProfile } from "./sources/preferences.ts";
import { createSearchService } from "./sources/search-service.ts";
import { createSourceStore } from "./sources/store.ts";
import {
  createBrowserFormReader,
  createEngineFormReaders,
} from "./ats/readers.ts";
import { browserOpenerFromEnvironment } from "./auth/browser.ts";
import { createSignInService } from "./auth/service.ts";
import { createEncryptedTokenStore } from "./auth/token-store.ts";
import { createEncryptedRelayPairingStore } from "./relay/pairing-store.ts";
import { createPairingController } from "./relay/pairing-controller.ts";
import { createRelayClient } from "./relay/relay-client.ts";
import {
  engineLoopbackFetch,
  localAnswerer,
  openDesktopSocket,
  pairingHolder,
  restoreRelayPairing,
} from "./relay/relay-wiring.ts";
import { createPrepService } from "./prep/prep-service.ts";
import { readResumeFile } from "./prep/resume-file.ts";
import {
  aiClientFromConfig,
  aiConfigFromEnvironment,
  aiLimitsFromEnvironment,
  bunEnvironment,
} from "./ai/config.ts";
import { createAiCallBudget, databaseAiUsageStore } from "./ai/ledger.ts";
import {
  freehireBaseUrlFromEnvironment,
  parseStartupConfig,
} from "./config.ts";
import { createVault, decodeMasterKey, encodeMasterKey } from "./db/crypto.ts";
import { sealPlaintextPersonalData } from "./db/personal-data.ts";
import { migrateEngineDatabase } from "./db/migrations.ts";
import { openEngineDatabase } from "./db/open.ts";
import { resolveWebDistDir } from "./api/static.ts";
import { startEngineServer } from "./api/server.ts";
import type { ApiSecurityConfig } from "./api/security.ts";
import { createHealthService } from "./obs/health.ts";
import { createLogger } from "./obs/logger.ts";
import { createLazyBrowserDriver } from "./browser/lazy-driver.ts";
import { adapterFor } from "./ats/index.ts";
import { createArtifactStore } from "./submit/artifacts.ts";
import { createDossierWriter } from "./submit/dossier.ts";
import { createSubmitExecutor } from "./submit/executor.ts";
import { createLiveViewHub } from "./submit/live-view.ts";
import { createHttpQuotaClient } from "./submit/quota.ts";
import { createSubmitSafety } from "./submit/safety.ts";
import { APPLICATION_STATES, overtureUserAgent } from "@overture/shared";

export const ENGINE_PACKAGE = "P2";

/** The states the engine owns; exported so a later package's smoke test can check the import graph. */
export { APPLICATION_STATES as ENGINE_STATES } from "@overture/shared";

function withBackfill(profile: SearchProfile): SearchProfile {
  return { ...profile, backfillDays: Math.max(1, profile.backfillDays) };
}

async function startFromStdin(): Promise<void> {
  const config = parseStartupConfig(await Bun.stdin.text());
  const clock = systemClock;
  const key = decodeMasterKey(config.dbKey);
  const database = openEngineDatabase(config.dbPath);

  migrateEngineDatabase(database);

  const vault = createVault(key);
  const bus = createEventBus();

  const logger = createLogger({
    directory: config.logsDir ?? join(dirname(config.dbPath), "logs"),
    clock,
  });

  try {
    const backfill = sealPlaintextPersonalData(
      { database, vault },
      { recoveryMode: config.recoveryMode },
    );

    if (backfill.rows > 0) {
      logger.info("personal_data.sealed", { rows: backfill.rows });
    }
  } catch (error) {
    // A partial pass leaves those rows readable through the store's plaintext-compat path; the next start retries.
    logger.error("personal_data.backfill_failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
  }

  const applications = createApplicationService({
    database,
    vault,
    clock,
    bus,
  });

  const timeZone =
    config.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const store = createStore({ database, vault, clock, timeZone });

  const mailAccount = createMailAccountStore({ database, vault });
  const mailService = createMailService({ account: mailAccount });
  const accountStore = createAtsAccountStore({ clock, database, vault });

  const closableStates = new Set(
    APPLICATION_STATES.slice(0, APPLICATION_STATES.indexOf("submitting")),
  );

  const freehireBaseUrl = freehireBaseUrlFromEnvironment(bunEnvironment());

  const freehire = createFreehireJobSource({
    baseUrl: freehireBaseUrl,
    userAgent: overtureUserAgent(config.version),
  });

  const sourceStore = createSourceStore(database.sqlite);

  const search = createSearchService({
    onJobClosed: (jobId) => {
      const application = applications
        .list()
        .find((row) => row.jobId === jobId);

      if (application === undefined || !closableStates.has(application.state)) {
        return;
      }

      applications.transition(application.id, {
        summary: "the posting is gone at re-check",
        to: "closed",
      });
    },
    profiles: () => store.getSearchProfiles(),
    source: freehire,
    store: sourceStore,
  });

  const allowedOrigins = [...config.shellOrigins];

  const security: ApiSecurityConfig = {
    token: config.apiToken,
    allowedOrigins,
  };

  const cityLookup = createCityLookup({ baseUrl: freehireBaseUrl });

  const matchCount = async (profile: SearchProfile): Promise<number> => {
    const count = await liveMatchCount(
      freehire,
      preferencesFor(withBackfill(profile)),
    );

    return count.total;
  };

  const matchPreview = async () => {
    const [profile] = store.getSearchProfiles();

    if (profile === undefined) {
      return [];
    }

    const matches = await previewMatches(
      freehire,
      preferencesFor(withBackfill(profile)),
    );

    return matches.map((job) => ({
      company: job.company,
      id: job.public_slug,
      place: job.location,
      score: null,
      title: job.title,
    }));
  };

  const aiEnvironment = aiConfigFromEnvironment(bunEnvironment());
  const tokenStore = createEncryptedTokenStore({ clock, database, vault });

  const relayPairingStore = createEncryptedRelayPairingStore({
    database,
    vault,
  });

  const relayPairings = pairingHolder();
  let enginePort = 0;

  const auth = createSignInService({
    clearRelayPairing: () => {
      relayPairingStore.clear();
      relayPairings.set(null);
    },
    callbackPort: () => enginePort,
    clock,
    fetch: async (url, init) => await fetch(url, init),
    openBrowser: browserOpenerFromEnvironment(bunEnvironment()),
    serverOrigin: config.serverOrigin,
    tokenStore,
  });

  const ai = aiClientFromConfig({
    budget: createAiCallBudget({
      limits: aiLimitsFromEnvironment(bunEnvironment()),
      now: () => clock.now(),
      store: databaseAiUsageStore({ clock, database }),
    }),
    config: aiEnvironment,
    deviceToken: () => tokenStore.get(),
    send: async (input, init) => await fetch(input, init),
    serverUrl: config.serverOrigin,
  });

  const health = createHealthService({
    aiStatus: () => {
      const pause = ai.pauseState();

      if (!pause.paused) {
        return "ok";
      }

      return pause.reason === "testing_cap"
        ? "paused_testing_cap"
        : "paused_budget";
    },
    clock,
    version: config.version,
  });

  // §10.2–§10.7: the one apply browser, the submit executor, its hard fixture guard and the Live view hub.
  // The browser is loaded on the first submit, never at boot: the compiled sidecar cannot embed Camoufox's data
  // files, so an eager import would stop the engine before it answers health.
  const browserProfile = join(dirname(config.dbPath), "browser-profile");

  const driver = createLazyBrowserDriver({
    headless:
      process.platform === "linux" && (Bun.env["DISPLAY"] ?? "") === ""
        ? "virtual"
        : false,
    os: null,
    profileDir: browserProfile,
    windowSize: [1280, 900],
  });

  const prep = createPrepService({
    ai,
    applications,
    clock,
    database,
    health,
    logger,
    // Greenhouse and bundle B read over HTTP. Rippling, Gem, Workday and SuccessFactors need the apply browser's
    // rendered read (§8 step 2). The read goes through the lazy driver, so Camoufox is still imported only when a
    // page is actually opened, never at boot (issue #80's chromium-bidi fix).
    reader: createEngineFormReaders({
      browser: createBrowserFormReader(async (url) => await driver.open(url), {
        selectorFor: (ats) => {
          const adapter = adapterFor(ats);

          return adapter !== null &&
            ats !== "workday" &&
            ats !== "successfactors"
            ? adapter.formSelector
            : null;
        },
        // Prep may sign in with a stored tenant account and read the form; it never creates one (§12.1).
        signIn: async ({ ats, page, tenant }) => {
          if (ats !== "workday" && ats !== "successfactors") {
            return false;
          }

          const account = accountStore.get(ats, tenant);
          const password = accountStore.passwordFor(ats, tenant);

          if (account === null || password === null) {
            return false;
          }

          const outcome = await createAccountPage(page, ats).signIn({
            email: account.email,
            password,
          });

          if (outcome !== "created") {
            return false;
          }

          accountStore.markLogin(ats, tenant);

          return true;
        },
      }),
    }),
    send: async (url, init) => await fetch(url, init),
    store,
    vault,
  });

  const live = createLiveViewHub({ clock });
  const artifacts = createArtifactStore({ database, vault });
  const dossiers = createDossierWriter({ database, vault });

  const submit = createSubmitExecutor({
    adapters: adapterFor,
    applications,
    artifacts,
    browser: driver,
    clock,
    database,
    dossiers,
    health,
    live,
    logger,
    pacing: createPacingService(database),
    quota: createHttpQuotaClient({
      send: async (url, init) => await fetch(url, init),
      serverOrigin: config.serverOrigin,
      token: () => tokenStore.get(),
    }),
    resume: () => readResumeFile({ database, vault }),
    safety: createSubmitSafety({ packaged: config.packaged }),
    store,
    vault,
  });

  // §6: recovery must release a quota claim whose submit was never clicked before it requeues anything.
  await submit.recover();

  const sources = createEngineSourceService(search, {
    clock,
    // §17: a poll that Health does not hear about leaves the screen saying "never polled".
    onPoll: (result, at) => {
      health.recordPoll(result, at);
    },
  });

  // §4.2–§8, #158: the consent gate and the Workday/SuccessFactors account flow. Nothing here runs without a
  // stored consent for one job, so the UI slice is the only caller. The account action is desktop-only.
  const accountService = createTenantAccountService({
    browser: createPlaywrightAccountBrowser(
      async (url) => await driver.open(url),
    ),
    clock,
    database,
    email: () => {
      const { email } = readFacts({ database, vault });

      return email !== undefined && email.trim() !== "" ? email : null;
    },
    mail: {
      wait: async (since) =>
        mailService.readVerification === undefined
          ? null
          : await mailService.readVerification(since),
    },
    person: {
      liveView: async ({ applicationId, waitMs }) => {
        await live.begin(applicationId, driver);

        const deadline = Date.now() + waitMs;

        /**
         * Waits until the person takes the wheel and hands it back, or the deadline passes.
         *
         * @param until The instant to stop waiting.
         * @param taken Whether a take-over has already been seen.
         * @returns True when the person took over and handed back.
         */
        const waitForHandBack = async (
          until: number,
          taken: boolean,
        ): Promise<boolean> => {
          if (Date.now() >= until) {
            return false;
          }

          if (live.takenOver()) {
            return await waitForHandBack(until, true);
          }

          if (taken) {
            return true;
          }

          await new Promise<void>((resolve) => {
            setTimeout(resolve, 1000);
          });

          return await waitForHandBack(until, taken);
        };

        try {
          return await waitForHandBack(deadline, false);
        } finally {
          await live.end("done");
        }
      },
      // The UI slice supplies the paste box; until then the honest fallback is code_not_found with Live view.
      requestCode: async () => await Promise.resolve(null),
    },
    recheck: async (jobId) => await sources.recheck(jobId),
    store: accountStore,
  });

  const scheduler = createScheduler({
    prune: () => {
      try {
        const report = pruneUnmatchedJobs({
          database,
          profiles: store.getSearchProfiles(),
        });

        if (report.jobsRemoved > 0) {
          logger.info("search.pruned", {
            applications: report.applicationsRemoved,
            jobs: report.jobsRemoved,
          });
        }
      } catch (error) {
        logger.error("search.prune_failed", {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
    services: createServices({
      mail: mailService,
      prep,
      sources,
      submit,
    }),
    clock,
    onError: (error) => {
      logger.error("scheduler.prep_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    },
  });

  const pairing = createPairingController({
    fetchImpl: async (url, init) => await fetch(url, init),
    holder: relayPairings,
    serverOrigin: config.serverOrigin,
    store: relayPairingStore,
    tokens: tokenStore,
  });

  const server = startEngineServer({
    accounts: accountService,
    auth,
    pairing,
    database,
    applications,
    store,
    health,
    logger,
    clock,
    version: config.version,
    security,
    bus,
    live,
    vault,
    ai,
    matchCount,
    matchPreview,
    places: async (query) =>
      (await cityLookup(query)).flatMap((suggestion) =>
        suggestion.kind === "country" ||
        suggestion.kind === "region" ||
        suggestion.kind === "city"
          ? [
              {
                id: suggestion.id,
                kind: suggestion.kind,
                name: suggestion.label,
              },
            ]
          : [],
      ),
    mail: {
      account: mailAccount,
      testConnection: async (credentials) =>
        await testMailboxConnection({
          connect: openMailboxSession,
          credentials,
        }),
    },
    recovery: {
      databasePath: config.dbPath,
      masterKey: key,
      onImportedKey: (recovered) => {
        process.stdout.write(
          `${JSON.stringify({ event: "recovery.imported", key: encodeMasterKey(recovered) })}\n`,
        );
      },
    },
    webDistDir: resolveWebDistDir(),
    port: config.port,
    // §7.0 step 5 / §7: Start and a preference save both begin a search under the saved query. The scheduler
    // prunes work the old query produced before it polls, and queues a forced poll if one is already running.
    beginSearch: () => {
      void scheduler.tick({ forcePoll: true });
    },
  });

  enginePort = server.port;
  allowedOrigins.push(server.url, server.url.replace("127.0.0.1", "localhost"));

  const watchdog = startParentWatchdog({
    parentPid: config.parentPid ?? process.ppid,
  });

  scheduler.start();

  logger.info("engine.ready", {
    port: server.port,
    version: config.version,
  });
  process.stdout.write(
    `${JSON.stringify({ event: "engine.ready", port: server.port, url: server.url })}\n`,
  );

  // The phone relay (`docs/SPEC.md` §13): one outbound socket, retried with backoff while the device token and the
  // pairing exist. The relay reads the token on every attempt and answers only the phone allow-list through this
  // engine's own loopback server.

  const relay = createRelayClient({
    serverOrigin: config.serverOrigin,
    tokens: tokenStore,
    pairing: relayPairings.current,
    answer: localAnswerer(server.url, config.apiToken, engineLoopbackFetch),
    connect: openDesktopSocket,
  });

  await restoreRelayPairing(relayPairingStore, relayPairings);
  void relay.start();

  let stopping = false;

  const shutdown = async (): Promise<void> => {
    if (stopping) {
      return;
    }

    stopping = true;
    scheduler.stop();
    watchdog.stop();
    relay.stop();
    await driver.close().catch(() => undefined);
    await server.stop();
    database.close();
    logger.info("engine.stopped");
  };

  const handleSignal = async (): Promise<void> => {
    await shutdown();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void handleSignal();
  });
  process.on("SIGTERM", () => {
    void handleSignal();
  });
}

if (import.meta.main) {
  await startFromStdin();
}
