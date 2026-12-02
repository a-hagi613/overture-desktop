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
| `web/src/lib/billing-api.ts` | `startCheckout()`, `openPortal()` returning a URL | The engine already opens the hosted page in the system browser, but the copied Overture page also assigns the URL in the webview. The desktop pages need a waiting state instead of navigating the app window; that is a UI decision outside this adapter. |
