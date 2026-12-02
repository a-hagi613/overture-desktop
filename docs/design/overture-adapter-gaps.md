# Overture adapter gaps

The copied Overture screens read Overture's data shapes. Where the engine or server has no matching field, the
adapter returns an honest empty value (`null`, `0`, `[]`, or an empty string) instead of inventing data. This file
records each of those fields and what the engine would need to fill it.

| File | Field | What the engine would need |
|---|---|---|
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
