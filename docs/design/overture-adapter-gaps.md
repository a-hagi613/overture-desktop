# Overture adapter gaps

Where a copied Overture module (`web/src`, Overture `origin/main` at `0f52307d`) reads a field or a route the desktop
engine or the `overture-next` server does not have, the adapter answers an honest empty value or the typed
`unavailable` result. Nothing here is faked, and no adapter guesses an answer (`docs/SPEC.md` §2).

The desktop build ships no surface that only Overture's Cloudflare Worker could power: `web/src/lib/desktop-features.ts`
switches each one off, and `docs/SPEC.md` decides when a flag may flip. Flipping one needs the row below closed.

| File | Field / surface | What the engine or server would need |
|---|---|---|
| `web/src/lib/inbox-api.ts` | `threads`, `counts`, `alias`, `loginEmail`, per-thread `messages`, `attachments`, `mailbox`, `apply-email` | A mailbox: the desktop engine stores applications, not the forwarded mail. It needs an inbox store (thread grouping, read state, snippets, classification), an attachment store with download routes, and the forwarding-address/apply-email profile fields. |
| `web/src/lib/calendar-api.ts` | Every `CalendarItem` (`kind`, `stage`, `source`, `closedReason`, `applicationId`), and the response's `timeZone` | Application events the engine does not record: interview and check-in moments, the stage change that puts an item on a day, the closed reason, and the user's saved time zone to bucket days in. |
| `web/src/lib/calendar-feed-api.ts` | `status.enabled`, `status.createdAt`, `status.rotatedAt`, and the issued `/calendar/<token>.ics` path | A server-side `.ics` feed: token minting, hashing and rotation, revocation, and a public read route. The token must never be derivable on the desktop, so this stays a server feature. |
| `web/src/lib/notifications-api.ts` | `notifications[]`, `now`, `unread`, `readAt`, and the read/read-all writes | A notification store with per-user rows, unread counts and read timestamps, plus the push path that marks `pushedAt`. The engine has none today. |
| `web/src/lib/code-wait-api.ts` | `waits[]`, `now`, `askAt`, `expiresAt`, and the paste outcome (`resolved` by whom, `expired`, `not_found`) | Mail code-wait tracking: which application asked the person for an employer's code, when it started and expires, and the resolution record. The engine does not pause an application for a code yet. |
| `web/src/lib/admin-api.ts` | Every admin resource (`overview`, users, attempts, jobs, billing, support, waitlist, system, LLM usage, …) and its `admin/api` routes | The Overture Worker's admin API. The desktop app has none and should not grow one by accident; a local diagnostics surface would need its own scoped contract before any of these loaders can be wired to it. |
| `web/src/lib/desktop-features.ts` | `inbox`, `calendar`, `calendar-feed`, `notifications`, `admin`, `code-wait`, `turnstile` flags | One contract per surface before its flag flips: the engine or server field the route and nav will read, covered by a test, with the flag turned on in a reviewable change. |
| `web/src/lib/account-api.ts` | `DeletionState.reauthenticated` | A recent reauthentication record exposed on `GET /v1/me` (or a deletion-state route) so the dialog can enable delete. |
| `web/src/lib/account-api.ts` | `sendReauthLink()` | A `POST /v1/account/reauth/link` server route that mails a reauthentication link, proxied by the engine. |
| `web/src/lib/account-api.ts` | `requestDeletion()` | A `POST /v1/account/delete` server route that starts erasure after reauthentication, proxied by the engine. |
| `web/src/lib/me-api.ts` | `Me.user.role` | `role` in `GET /v1/me`, so the owner admin portal can appear. |
| `web/src/lib/me-api.ts` | `Me.adminOrigin`, `Me.adminOwnerEmail` | The admin portal origin and owner email in `GET /v1/me`; the desktop has no admin portal host yet. |
| `web/src/lib/me-api.ts` | `Me.user.emailVerified` | `emailVerified` in `GET /v1/me`; it stays false until the server reports it. |
| `web/src/lib/me-api.ts` | `Me.socialProviders` | The provider list in `GET /v1/me`; the desktop sign-in offers Google only. |
| `web/src/lib/billing-api.ts` | `BillingState.balance` paid/trial queued, released, reserved and expiring values | A per-allowance ledger in `GET /v1/billing` (granted, used, left, released, reserved, expiring) instead of only the period counters. |
| `web/src/lib/billing-api.ts` | `BillingState.planKind` for the owner plan | A plan kind the copied screens can express; Overture has no `owner`, so the desktop maps it to `none`. |
| `web/src/lib/billing-api.ts` | `BillingState.applicationsLeft` for the unlimited owner plan | A way to express "unlimited"; the adapter reports `0` until one exists. |
| `web/src/lib/billing-api.ts` | `BillingState.enabled` when Stripe is unconfigured | A `200` answer with `enabled: false`; the server currently answers `503` and the engine maps that to an error. |
| `web/src/lib/trial-api.ts` | `startCardSetup()` | A server trial setup route (SetupIntent plus hosted card page) proxied by the engine; the call refuses until then. |
| `web/src/lib/trial-api.ts` | `verifyTrialCard(sessionId)` | A server trial verification route that grants or declines the trial; the call refuses until then. |
| `web/src/lib/consent-api.ts` | `fetchConsent()`, `acceptConsent(version)` | A server consent record storing the accepted terms version; the adapter reports nothing accepted and refuses to record one. |
| `web/src/lib/consent-api.ts` | `fetchConsentVersions()` | Server-published terms versions and text; the adapter returns an empty list. |
| `web/src/lib/support-access-api.ts` | `SupportAccessEntry[]` | A server support-access audit trail and a read route; the adapter returns an empty list. |
| `web/src/lib/notification-preferences-api.ts` | `fetchNotificationPreferences()` | A per-user preference store; the adapter reports the documented all-on default. |
| `web/src/lib/notification-preferences-api.ts` | `saveNotificationPreference(input)` | A server route to save one switch; the adapter refuses until it exists. |
| `web/src/lib/auth-client.ts` | `authClient.revokeOtherSessions()` | A server-side session list and revoke endpoint reachable from the engine; the call refuses until then. |
| `web/src/lib/auth-client.ts` | `authClient.signIn.magicLink()` | An email magic-link flow on the desktop; the engine only opens the Google sign-in page. |
| `web/src/lib/auth-client.ts` | `authClient.signIn.social({ provider: "linkedin" })` | A LinkedIn provider on the account server; the desktop offers Google only and refuses the rest. |
| `web/src/components/signin-card.tsx` | `GET /api/me` (`socialProviders`, `turnstileSiteKey`, `turnstileScriptUrl`, `adminOwnerEmail`) and `POST /api/auth/demo/sign-in` | A local answer the copied page can read: Google as the one provider, with no Turnstile and no demo account. Until then the copy hides its Google button and the desktop uses `/desktop/sign-in`. |
| `web/src/lib/billing-api.ts` | `startCheckout()`, `openPortal()` returning a URL | The engine already opens the hosted page in the system browser, but the copied Overture page also assigns the URL in the webview. The desktop pages need a waiting state instead of navigating the app window; that is a UI decision outside this adapter. |

| `web/src/lib/board-api.ts` | `ApplicationDetail.posting.salaryCurrency`, `salaryMinMinor`, `salaryMaxMinor`, `salaryPeriod` | Salary fields on the application detail (or the job posting read) |
| `web/src/lib/board-api.ts` | `ApplicationDetail.workplace` | The job's work mode (`remote`, `hybrid`, `onsite`) on the detail contract |
| `web/src/lib/board-api.ts` | `ApplicationDetail.dossier` | The dossier record on the detail, or a dossier route |
| `web/src/lib/board-api.ts` | `ApplicationDetail.screenshots`, `receipt` | Artifact and receipt rows linked to the application |
| `web/src/lib/board-api.ts` | `ApplicationDetail.mail` | Mail threads linked to the application (P13) |
| `web/src/lib/board-api.ts` | `ApplicationDetail.snapshot.resume`, `resumeSha256`, `resumeLines`, `confirmedBy`, `consentVersion`, `costMicros`, `provider` | The as-sent snapshot fields; the engine stores answers and documents but not these submission facts |
| `web/src/lib/board-api.ts` | `ApplicationDetail.companyLogoUrl`, `BoardCard.logoUrl` | A stored employer logo URL |
| `web/src/lib/board-api.ts` | `BoardCard.sendsAt`, `sendAt`, `queuePosition`, `position` | Per-card pacing and queue position from the submit service |
| `web/src/lib/board-api.ts` | `BoardCard.note` | A stored note and tone per card |
| `web/src/lib/board-api.ts` | Interviews lane (`screening`, `interviewing`, `offer`) | Engine states for the interview stages; today only pre-submit and submitted states exist |
| `web/src/lib/board-api.ts` | `moveStage` / `undoStage` | A stage route and an undo record; only closing (reject) is supported today |
| `web/src/lib/ready-api.ts` | `ReadyPlan.consentVersion` | The consent version shown when the card was prepared |
| `web/src/lib/ready-api.ts` | `ReadyPlan.resume.filename`, `uploadedAt` | Resume metadata on the card detail |
| `web/src/lib/ready-api.ts` | `ReadyCard.sendAt`, `queuePosition` | The pacing schedule the submit service will use |
| `web/src/lib/home-api.ts` | `HomeResponse.planKind`, `planApplications`, `applicationsLeft`, `endingGrant`, `trialUsed` | The account plan and quota from `GET /api/v1/me` |
| `web/src/lib/home-api.ts` | `HomeResponse.recentInbox`, `activity.failed`, `activity.sent` | Inbox rows and per-application activity rows |
| `web/src/lib/home-api.ts` | `HomeResponse.checkIns`, `checkInDue` | The follow-up check-in schedule |
| `web/src/lib/home-api.ts` | `HomeResponse.reviews.list` | The review rows (the dashboard only carries the total) |
| `web/src/lib/home-api.ts` | `HomeResponse.newMatches.items` | The new-match rows (the dashboard only carries counts) |
| `web/src/lib/home-api.ts` | `HomeResponse.inProgress.items` | One row per in-progress application |
| `web/src/lib/home-api.ts` | `HomeResponse.nextSendAt`, `queue` | The next scheduled send and its queue position |
| `web/src/lib/home-api.ts` | `HomeRange.interviewsBooked`, `replies`, `sentDelta` | Interview, reply and previous-range counts per range |
| `web/src/lib/home-api.ts` | `useRunning` | A pause/resume route; the dashboard exposes sending state but no user control |
| `web/src/lib/matches-api.ts` | `MatchRow.reasons` | The score's stored reason sentences on each match row |
| `web/src/lib/matches-api.ts` | `useApplyToPosting` | A route that starts an application from a match |
| `web/src/lib/profile-api.ts` | `ResumeRecordView.bytes`, `pages`, `filename`, `sha256`, `uploadedAt` | Resume metadata, and a route that serves the PDF bytes to the desktop |
| `web/src/lib/profile-api.ts` | `resumeFileUrl` | A local resume file URL; the desktop never receives the bytes |
| `web/src/lib/profile-api.ts` | `StrengthenFact.unlocked` and `StrengthenView.unlocks` | How many questions each optional fact unlocks |
| `web/src/lib/profile-api.ts` | `FactRecordView.revision` | Fact revision numbers |
| `web/src/lib/profile-api.ts` | `TargetsResponse.version` | A version counter on the saved target set |
| `web/src/lib/profile-api.ts` | `SkipCompany.id` | Stable employer ids; the adapter derives ids from names |
| `web/src/lib/profile-api.ts` | `ProfileSettings.pendingTimezone`, `pendingTimezoneAt` | The pending-timezone record |
| `web/src/lib/onboarding-api.ts` | `OnboardingState.onboardedAt` | The time onboarding was started; the adapter uses the current time as a completion marker |
| `web/src/lib/onboarding-api.ts` | `OnboardingState.applicationsLeft` | The account quota on the onboarding state |
| `web/src/lib/onboarding-api.ts` | `OnboardingMatches.matches[].reason`, `why` | The match reasons and explanation sentences |
| `web/src/lib/onboarding-api.ts` | `OnboardingMatches.matches[].employmentType`, `workplace`, `salary*` | Employment, work-mode and salary fields on the preview |
| `web/src/lib/onboarding-api.ts` | `OnboardingMatches.pickLimit`, `poolCount`, `trialAvailable`, `planKind` | Plan-aware pick limits and pool counts |
| `web/src/lib/onboarding-api.ts` | `saveOnboardingMatches` persistence | A route that stores the chosen posting ids |
| `web/src/lib/onboarding-api.ts` | `useSettleOnboarding` | The trial-card settle route and its prepared counts |
| `web/src/lib/places-api.ts` | `PlaceSuggestion.meta` | A display region on the engine place; the adapter uses the kind name |
| `web/src/lib/workspace-search-api.ts` | `WorkspaceSearchResponse.emails`, `interviews`, `reviews` | Mail, calendar and open-review search results |
| `web/src/lib/workspace-search-api.ts` | application, review and interview matching | A server or engine search route; the adapter matches the application list locally |
| `web/src/lib/nav-api.ts` | `NavCounts.inboxUnread` | Inbox rows and their unread flag |
| `web/src/lib/export-api.ts` | entire export state, `fetchExportState`, `requestExport`, `downloadExport` | An account-export route (the diagnostics bundle is not the user's data export) |
| `web/src/lib/live-events.ts` | mail, calendar, review, billing and profile topics | Engine events for those domains; the socket carries application state, needs-you and today only |
| `web/src/lib/live-events.ts` | `BoardMovedEvent.source` | The event source; every engine state change is reported as `system` |
| `web/src/desktop/health-report.ts` | `HealthResponse.detail` (`jobsFound`, `jobsDropped`, `dropsByReason`, `queuesByState`, `atsRates`, `aiSpendMicros`, `engineMemoryMb`, `browserMemoryMb`, `serverReachable`) | The engine's `HealthService.response()` must fill the optional `detail` block the shared contract already defines; today it returns only the base health fields, so the screen names those §17 metrics instead of showing numbers. |
