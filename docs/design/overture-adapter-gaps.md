# Overture adapter gaps (#182)

The copied Overture screens read data the desktop engine and the `overture-next` account server do not hold yet.
Each adapter returns an honest empty value (or refuses the action) for these fields instead of inventing data.
This table is the work list for closing them: one row per file field that needs an engine or server change.

| File | Field / export | What the engine or server would need |
| --- | --- | --- |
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
