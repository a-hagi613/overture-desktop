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
