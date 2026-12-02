# Overture — Specification

Status: **final draft for owner sign-off** · 2026-12-02
This file is the single source of truth. `AGENTS.md` says how to work; `README.md` says how to run.
**must** = enforced by code and a test. **should** = default, may change by PR. Anything not written here is out of scope.

---

## 1. Product in one paragraph

Overture is a desktop app (Windows + macOS) that finds jobs matching the user's preferences, prepares truthful
applications, shows them one card at a time, and — only after the user approves each one — fills and submits it in a
hidden, human-like browser on the user's own computer and home internet. All job data stays on the user's computer.
A small Overture server on Cloudflare holds only the account, plan, usage counts, and an encrypted relay for a
read-only phone web app. Same name, brand and design system as the existing Overture web product.

## 2. Hard rules (must, each has a test)

1. **Never submit without approval.** `approved` is reachable only by the user's Approve action on that card.
2. **Never invent an answer.** Only fields on the guess whitelist (§8) may be guessed, and they are flagged ⚠️.
3. **Never apply twice** to the same job `(ats, tenant, posting_id)`, from any source, ever.
4. **Never submit if what is on the page differs from what was approved** (pre-submit diff, §10.4).
5. **Never half-submit or retry blindly.** A crash during submit → `maybe_submitted`, never auto-retried.
6. **Job data never leaves the computer** except: AI requests (passed through our server to Anthropic, not stored),
   encrypted relay bytes (phone), and counts (usage). The server stores no job, resume, answer or prompt content.
7. **Nothing sensitive in git.** No real names, emails, phones, resumes, answers, tokens or keys in the repo (§16).
8. **Real applications only from a real user's machine.** The devbox never submits to a real ATS.

## 3. Glossary

| Term | Meaning |
|---|---|
| Posting | One row returned by FreeHire. |
| Job | Canonical identity `(ats, tenant, posting_id)`. Many postings can map to one job. |
| Application | The user's attempt at one job. Exactly one state (§6). |
| Adapter | Code that reads, fills and confirms one ATS family's form. |
| Question bank | The user's saved facts and answers. The only source of truth for answers. |
| Card | The review screen for one application in `ready`. |
| Dossier | Immutable record of exactly what was submitted (fields, files, screenshots). |
| Engine | The Bun process on the user's computer that does all the work. |
| Server | The Overture Cloudflare Worker (accounts, plans, AI pass-through, relay, website). |
| Phone app | The read-only PWA (installable web app) served by the server. |

## 4. Architecture

```
 USER'S COMPUTER                                     CLOUDFLARE (same account as Overture)      PHONE
 ┌───────────────────────────────────────────┐      ┌──────────────────────────────────┐   ┌────────────┐
 │ Tauri shell ──spawns──▶ Engine (Bun)      │ ───▶ │ Worker  overture-next            │◀──│ PWA        │
 │  window loads 127.0.0.1:<port>            │ HTTPS│  • Google sign-in (better-auth)  │   │ read-only  │
 │                 │                         │      │  • plans, daily quota, counts    │   │ web push   │
 │                 ├─ playwright ─▶ Camoufox │      │  • AI pass-through → Anthropic   │   └────────────┘
 │                 ├─ fetch ─▶ FreeHire API  │      │  • RelayDO per user (E2E bytes)  │
 │                 └─ IMAP ─▶ user's mailbox │ ◀═══▶│  • website, download page, PWA   │
 │  SQLite (encrypted columns) = ALL job data│  WSS │ AccountDO (SQLite): users, plans,│
 └───────────────────────────────────────────┘      │  invites, usage, push subs       │
                                                    └──────────────────────────────────┘
```

### 4.1 Desktop
- **Shell** (Tauri 2.13.x, Rust): window, tray/menu bar, start at login, native notifications, single instance,
  keep-awake while plugged in (setting, default on), updater, OS keychain. Spawns the engine with a random port, a
  one-time API token and the DB key over stdin. Kills the engine on exit (Windows Job Object, macOS process group).
  No business logic in Rust.
- **Engine** (Bun, `bun build --compile` per OS, shipped as a Tauri sidecar): all logic. Hono HTTP + WebSocket on
  `127.0.0.1` only. Every request needs the bearer token; requests with a foreign `Host` or `Origin` are rejected;
  WebSockets authenticate on connect. Exits when the parent PID disappears (checked every 5 s).
  `drizzle/` migrations ship as Tauri resources and are resolved from the executable's folder (must, packaged smoke test).
- **Apply browser**: Camoufox (§5), persistent profile, pinned fingerprint, `humanize: true`. One instance, one page
  at a time. The window is **on-screen, behind the app window** (never minimised or off-screen: Windows occlusion
  throttling and macOS App Nap freeze it). Firefox prefs disable occlusion tracking; the shell holds a no-sleep
  assertion while a fill is running.

**Tauri rules (must; from the Tauri v2 security docs and the vendored `tauri-v2` skill):**
- `main.rs` is a thin passthrough; all shell code lives in `lib.rs`. Single-instance plugin registered first.
- Capabilities are least-privilege. The webview (origin `http://127.0.0.1:<port>`) gets a `remote` capability with
  only: notification, open-URL (for sign-in) and updater check. No fs, shell or process permissions for the webview.
- The shell plugin is scoped to the one engine sidecar (`externalBin`, target-triple file names). Strict CSP.
- Updater artifacts are signed with a Tauri updater key (free; private key only in GitHub Actions secrets).
- Builds use `tauri-apps/tauri-action` on Windows and macOS runners.
- Agent testing uses `tauri-plugin-mcp-bridge` (hypothesi/mcp-server-tauri) behind a cargo feature `dev-mcp`,
  compiled into debug builds only. CI fails if a release build contains it.

### 4.2 Server (Cloudflare)
- One Worker `overture-next`, public at **`https://overture-next.<account>.workers.dev`** (free address). The
  origin is a config value (`PUBLIC_ORIGIN`), never hard-coded, so moving to `tryoverture.com` later is a config +
  route change only. **The existing tryoverture.com Worker, zone and data are not touched** until the owner says
  "cut over" (package P14 prepares it).
- Same Cloudflare account as Overture (already on Workers Paid with spend guards). The design stays inside the
  included allowances: no Containers, Browser Run, Queues, D1, KV or Workers AI.
- **AccountDO** (one SQLite Durable Object, `drizzle-orm/durable-sqlite`): users, sessions, invites, plans, daily
  quota claims, monthly AI usage, push subscriptions, relay pairings. Nothing else.
- **RelayDO** (one per user, WebSocket Hibernation): the desktop holds one outbound socket; phone requests are
  forwarded to it as opaque encrypted frames (§13). Idle cost ≈ 0.
- **Static assets**: the website (landing at `/`, download page, sign-in and account pages) and the phone PWA at
  `/app`.
- **Secrets** (wrangler secrets only): `ANTHROPIC_API_KEY`, `BETTER_AUTH_SECRET`, Google OAuth client id/secret,
  `VAPID_PRIVATE_KEY`, `ADMIN_TOKEN`, `STRIPE_SECRET_KEY` (test mode only; a live `sk_live_…` key is refused) and
  `STRIPE_WEBHOOK_SECRET`. **Variables**: `STRIPE_PRICE_WEEK`, `STRIPE_PRICE_MONTH`, `STRIPE_PUBLISHABLE_KEY`
  (optional) and `STRIPE_API_BASE_URL` (stripe-mock only).

### 4.3 Phone
A PWA served by the server at `/app` (install from the browser, "Add to Home Screen"). No App Store, no Play Store.
Read-only. Push notifications via Web Push with VAPID keys (iOS 16.4+ needs the app added to the Home Screen).
Reaches the desktop only through the relay.

## 5. Technology (pinned exactly; bumps only by PR with green CI)

| Area | Choice |
|---|---|
| Shell | Tauri 2.13.x + official plugins: tray, autostart, notification, single-instance, updater, shell (sidecar); keychain via the `keyring` crate |
| Engine | Bun 1.4.5, TypeScript, Hono 4.13, Drizzle 0.45 / drizzle-kit 0.31, `bun:sqlite` (WAL, `synchronous=FULL`), Zod 4, imapflow |
| Browser | Camoufox build `v159.0-beta.43` via npm `camoufox` 0.5.9 (peer range overridden) · `playwright-core` + `@playwright/test` **1.64.1 exactly** (1.65 breaks Camoufox) |
| UI | React 19.3, Vite 8, Tailwind 4.3, Radix, lucide, motion, sonner, TanStack Query 5, react-router 8, dnd-kit — Overture `DESIGN.md` |
| Server | Cloudflare Workers + Durable Objects (SQLite), Hono, better-auth (Google; bearer plugin), wrangler, Stripe (test mode) |
| AI | Anthropic `claude-haiku-5-5`; direct calls for every step a person waits on (including scoring each card during prep); Message Batches only for deferred work nobody waits on |
| Lint/format | oxlint + Overture's copy/anti-slop rules, Prettier, gitleaks |

**Patchright** is not used. It may be added only if a measured ATS cannot work on Camoufox and the owner approves.

## 6. Application state machine (must)

```
discovered → prepping → ready → approved → queued → filling → verifying → submitting → submitted → confirmed
                 │         │                           │          │            │
                 └──────→ needs_you ←──────────────────┴──────────┘            └→ maybe_submitted
ready → rejected (user)        any state before submitting → closed (job page gone at re-check)
```
- Each transition writes an `events` row in the same SQLite transaction as the state change.
- `ready → approved` only via `POST …/approve` carrying the hash of the answers shown on the card; a stale hash is refused.
- `submitting` is entered only when: pre-submit diff is empty, pacing allows, and a server quota claim succeeded (§11).
- On engine start: `filling|verifying` → `queued` (attempt+1, max 3, then `needs_you`); `submitting` → `maybe_submitted`.
- `maybe_submitted` is resolved only by a confirmation check or the user. Never auto-retried.
- `needs_you` reasons: `captcha`, `new_question`, `missing_answer`, `code_not_found`, `login_failed`,
  `account_exists`, `diff_mismatch`, `adapter_error`, `quota_unavailable`. Resolving returns to the prior state.
- `closed` is set only after the engine re-checks the ATS page itself. A FreeHire closure event alone never closes a
  job (FreeHire closes copies, not jobs).

## 7. Onboarding and search

### 7.0 Onboarding (same flow and screens as Overture)
Port Overture's onboarding as-is (`src/web/routes/onboarding*.tsx`, `src/server/onboarding/*`, Overture SPEC §15),
including the plan step. Resumable; the user can leave and come back to the same step.

| Step | Screen | What it does |
|---|---|---|
| 1 Sign in | Google sign-in (§11.1) | Invite-only; waitlist page otherwise |
| 2 Resume | Upload one PDF | Haiku resume reader extracts facts and resume lines (lines are what cover letters cite) |
| 3 Fill the gaps | One screen, pre-filled from the resume | Only missing facts are asked: contact, links, work authorization, sponsorship, salary expectation, start date/notice, relocation, EEO "prefer not to say" choices. Saved as confirmed facts |
| 4 Preferences | Overture's role and place pickers | Roles = FreeHire categories (Overture's 29 categories / 272-role taxonomy) + optional title words; places = FreeHire place ids (countries, regions, cities) + work mode; employers to exclude; current employer (always excluded); **live count** of matching open jobs; time zone taken from the computer |
| 5 Plan | Weekly / Monthly plan picker | The trial is included. A paid plan opens Stripe Checkout in the system browser and the step advances when the signed webhook changes `/v1/billing` (§11.2). Billing disabled or unavailable → continue on the trial |
| 6 Matches | Ordered preview of the first matches | "Start" saves preferences and begins the first search + prep |

Preferences stay editable in Settings → Preferences (same pickers). **These preferences are the FreeHire query;**
nothing about search is hard-coded (lint rule: no country/city literals outside fixtures and tests).

### 7.1 FreeHire (the only source) — port Overture's client
Port `src/shared/freehire.ts`, `src/shared/freehire-categories.ts`, `src/server/jobs/{source,freehire-source}.ts`,
`src/server/places/*` and `src/server/onboarding/freehire-matches.ts` (Overture ADR 0047/0048). That gives, unchanged:
- `GET /api/v1/jobs/search` with comma-separated multi-values, `sort=created_at&order=desc`, `limit=100`, offset
  paging under FreeHire's `offset + limit ≤ 10,000` ceiling, ≤ 2 requests/s, backoff on `429` (`Retry-After`) and `5xx`.
- `category` from the chosen roles, title words via `q` + `q_fields=title`, place facets from the chosen places
  (geography facets widen each other; category ANDs with them). Work mode is never a hard filter.
- The `source` facet limited to the supported ATS families (`FREEHIRE_SOURCE_TO_ATS`), so unsupported ATSes are
  never fetched.
Desktop-only changes: `User-Agent: Overture/<version>`; the first run backfills 7 days, then polls at engine start and
every 30 min for new postings; `/jobs/changes` feeds re-checks, never closures. Requests go from the user's computer,
never through the server.

### 7.2 Identity (must)
- Follow `apply_url` redirects (HEAD, max 3 hops, no JS) to the employer ATS URL → parse `(ats, tenant, posting_id)`
  with the ported `posting-identity.ts`. Company = registrable domain of the employer.
- Unsupported ATS or unparseable URL → dropped and counted in Health (`unsupported_ats`, `identity_failed`).
- Upsert `jobs` with **unique(ats, tenant, posting_id)**; a job gets at most one application, forever.

### 7.3 Supported ATS families
The 28 families in Overture's `FREEHIRE_SOURCE_TO_ATS` (`src/shared/freehire.ts`), plus Workday and SuccessFactors:
- **Greenhouse** (package P8, first).
- **Bundle A:** Lever, Ashby, Workable, SmartRecruiters, Teamtailor, Recruitee, Personio.
- **Bundle B:** BambooHR, Breezy, JazzHR, Pinpoint, Rippling, Gem, Jobvite.
- **Bundle C:** Manatal, CareerPlug, Zoho Recruit, Hireology, Softgarden, JOIN, HiringThing.
- **Bundle D:** Paylocity, isolved Hire, ApplicantPro, CATS, onlyfy, HERP.
- **Workday, SAP SuccessFactors** (forms appear only after sign-in; email + tenant account in §12, package P13).
- Everything else (Taleo, iCIMS, Dayforce, UKG, ADP, custom portals, unknown) is filtered out. No manual column.
- Until a family's milestone ships, its jobs are kept as `discovered` (not shown) and prepped when it ships.
- **Workday and SuccessFactors cards cannot be built before a tenant account exists.** Prep runs before the user
  approves anything, so creating accounts with employers the user never chose would be wrong. Those jobs stay
  `discovered` with no card. **Open question (#158):** build the card from the public posting and create the account
  after approval, show a "Create account and read the form" action on the discovered job, or leave the family
  invisible until an account exists. Until the owner decides, the code keeps them `discovered`.
- A family that cannot work on Camoufox (Firefox engine) stays disabled until fixed; it is reported, not worked around.

## 8. Prep (turns a job into a card)

1. **Re-check** the ATS page is live (HTTP). Gone → `closed`.
2. **Read the form** with the adapter's HTTP reader (Greenhouse questions API, Lever HTML, Ashby GraphQL, Workday CXS…);
   browser read only if HTTP cannot see it. Cache the parsed plan by form signature.
3. **Knockout scan** (rules, no AI): citizenship, clearance, relocation, licences → ⚠️ on the card. Never skips a job.
4. **Answer plan:** rules → question catalog → question bank. Globally new questions get one Haiku mapping call that
   returns only a *kind* (`fact` / `open_text` / `consent` / `skip` / `unknown`) and a fact key; **the model never
   chooses an option value**.
   - **Guess whitelist** (exact list, editable in Settings): "How did you hear about us" (→ "Job board"),
     preferred-name format (from the name fact), "Are you 18 or older" (from the birth-year fact only). Guesses are ⚠️.
   - **Never guessed:** work authorization, sponsorship, salary, start date, notice period, relocation, criminal
     record, legal attestations, EEO/demographics, anything containing certify/attest/confirm/declare.
   - Unknown required field → card is still built, the field is shown empty and highlighted, Approve is disabled
     until the user fills it ("Remember" saves it to the bank). The stored answer has source `blank` (§14.1); nothing
     is invented. Optional unknowns stay blank.
5. **Writing** (cover letter / "why us") only when the form has that field. Template + 2–3 slots filled by Haiku.
   Every sentence must cite a resume line id; uncited factual sentences are deleted (ported `grounding.ts`). The
   anti-slop lint must pass, otherwise **no letter** and an optional field stays blank (a required one → needs the user).
6. **Score** — one synchronous Haiku call per card during prep, so the card is reviewable with its score at once.
   The score only orders the review queue and never skips a job; a failed call leaves that card's score null and the
   card reviewable, and the next prep pass asks again. Batching is reserved for deferred work nobody waits on
   (rescoring after a preference change, prepping families not yet shipped, nightly maintenance), never for a card
   being shown now.
7. → `ready`, desktop notification ("3 new cards").

All AI calls go through the server (§11.3) unless a development machine explicitly enables a direct key. If AI is
unavailable, steps 4 (new questions), 5 and 6 wait; nothing is guessed.

## 9. Review (one card at a time)

- Ported from Overture `ready.tsx` / `review.tsx`. Keys: **A** approve · **E** edit · **R** reject · **→** later.
  Swipe on touch screens.
- Card content order: ⚠️ guesses, knockout flags, empty required fields → key fields (work auth, salary,
  location, start date) → cover letter → everything else collapsed.
- Card shows company, title, place, score, earliest send time (pacing) and the ATS family icon.
- **No auto-approval, ever.** Every application is approved by a person.
- Board columns: Ready · Approved/Queued · Submitting · Submitted · Needs you · Rejected/Closed.

## 10. Submit (P9)

### 10.1 Pacing (must)
Per company: ≤ 1 submit per calendar day and ≤ 3 per rolling 7 days. Per ATS family: ≥ 180 s between submits.
User daily limit (Settings: on/off + number, never above the plan's cap). "Day" uses the user's time zone; times
are stored in UTC.

### 10.2 Executor
Takes the next `queued` application that pacing allows → opens the job in Camoufox → fills with the adapter →
`verifying` → quota claim → `submitting` → click submit → `submitted` → `confirmed` when the adapter's success signal
(URL or text) is seen. Unknown result → `maybe_submitted`.
Human behaviour: Camoufox `humanize`, typing 40–90 ms per character with jitter, fields scrolled into view,
0.5–2 s pauses, target ≤ 60 s per page.

### 10.3 BrowserDriver interface
```ts
interface BrowserDriver {
  open(url: string): Promise<Page>                                  // Playwright Page
  screencast(on: boolean, onFrame?: (jpeg: Uint8Array) => void): Promise<void>
  input(evt: PointerOrKeyEvent): Promise<void>                      // Live view take-over
  close(): Promise<void>
}
```
One implementation: Camoufox.

### 10.4 Pre-submit diff (must)
Re-read every filled field from the DOM and compare (normalised) to the approved answers. Any difference, a new
required field, a changed file, or a posting-identity mismatch → `needs_you(diff_mismatch)`. Submit only on an empty diff.

### 10.5 Captchas
Captcha detected → `needs_you(captcha)` + notification; the user solves it in Live view; the executor resumes.
Captcha rate per ATS is recorded in Health. No paid solver unless the measured rate forces a new owner decision.

### 10.6 Live view
The engine streams `page.screencast` JPEG frames over the authenticated WebSocket only while the panel is open.
Take-over: the UI sends pointer/keyboard events; the executor pauses until "Hand back".

### 10.7 Dossier
On submit: every field value, files sent, page screenshots (sensitive fields masked) and the confirmation
screenshot are saved encrypted and linked from the application timeline.

## 11. Accounts, plans, AI (server)

### 11.1 Sign-in (desktop)
1. Engine opens the system browser at `{PUBLIC_ORIGIN}/desktop/sign-in?state=S&challenge=C&port=P` (PKCE).
2. Worker runs Google sign-in (better-auth, scopes `openid email profile` only). Not on the invite list → "You're on
   the waitlist" page, flow ends.
3. Worker redirects to `http://127.0.0.1:P/auth/callback?code=X&state=S`.
4. Engine calls `POST /v1/desktop/token {code, verifier}` → device token (rolling 90 days, revocable). The token is
   sealed with the database key — which itself lives in the OS keychain — behind a `TokenStore` interface, not
   written to the keychain directly; a keychain-backed `TokenStore` can come later. If the token or key is lost, the
   user signs in again (no data loss).

The phone signs in on the website the normal way (cookie session) and then pairs (§13).

**Live `overture-next` (P5):** the Worker also serves the browser pages `/sign-in` and `/account` beside the desktop
PKCE flow. `/sign-in` runs the same Google sign-in and invite gate and sets the cookie session that `/account` and the
phone use; `/desktop/sign-in` stays the only entry point that mints a desktop device token, and `/account/sign-out`
ends the browser session.

### 11.2 Plans and quota (must)
Plans are data in `shared/plans.ts`, copied from Overture. The two paid plans are bought with Stripe Checkout
(test mode) and managed in the Stripe Customer Portal:

| Plan | Applications | Daily cap | Price |
|---|---|---|---|
| `trial` | 3 total | 10 | included with an invitation |
| `week` | 50 per 7 days | 10 | $9.99 per 7 days |
| `month` | 250 per 30 days | 10 | $29.99 per 30 days |
| `owner` | unlimited | the owner's daily-limit setting | — |

- `GET /v1/me` → `{ user, plan, limits, usedToday, usedPeriod, aiBudgetLeftMicros }` (fetched at start and hourly).
- `POST /v1/quota/claim {applicationId}` → `200 {remainingToday}` or `429 {reason}`. Idempotent per application.
  Called right before `submitting`; no claim → no submit (`needs_you(quota_unavailable)` if the server is unreachable).
- `POST /v1/quota/release {applicationId}` if the submit was never clicked.
- **Billing routes:** `GET /v1/billing`, `POST /v1/billing/checkout`, `POST /v1/billing/portal` and
  `POST /v1/billing/webhook`. The browser account page posts the no-JavaScript forms
  `/account/billing/checkout` and `/account/billing/portal`. The webhook is
  `{PUBLIC_ORIGIN}/v1/billing/webhook` (in production, `https://overture-next.<account>.workers.dev/v1/billing/webhook`).
- **Webhooks (must):** raw bytes verified with `STRIPE_WEBHOOK_SECRET` inside a five-minute window and refused when
  the secret is unset; a 1 MB body cap; every event id claimed once in `stripe_events` in the same transaction that
  writes the plan, so redelivery changes nothing. Checkout uses a ten-minute idempotency key per account and plan.
  A live `sk_live_…` key is refused, so billing stays test mode only.
- **Plan changes:** `invoice.paid` grants the named paid plan for its period; a cancelled or expired subscription
  returns the account to `trial`; an admin assignment (§11.4) always wins and Checkout is refused for it. A period
  that runs out returns the account to `trial`. `GET /v1/me` and quota claims read the same row, so a webhook change
  is visible at once.
- **Disabled billing:** when Stripe secrets or price ids are absent, every billing route answers
  `503 billing_disabled`; onboarding and the account page then offer the trial and the deployment still works.
- Plans are also assigned by the owner with an admin command (§11.4).

### 11.3 AI pass-through
- `POST /v1/ai/messages` and `/v1/ai/batches[...]` forward to Anthropic with the server's key (owner pays for now).
- Per-user monthly AI budget (ported `platform/llm/budget.ts`, `caps.ts`); over budget → `429`, AI work pauses.
- **Local credit guard (must).** Before every call — direct development key or server pass-through — the engine
  reserves from counters persisted in its SQLite `settings` row, so a restart cannot reset them. The defaults are
  **40 calls per UTC day** and **$3.00 of estimated spend per UTC month**; each batch member counts as one call, and
  the estimate is an upper bound from the prompt size and output ceiling at Haiku rates. Hitting either cap pauses
  AI work exactly like a server `429`: no call, no guessed answer, and prep still builds a card without a letter or
  score. The environment overrides exist only outside a production build.
- **Scoring slots.** Scoring has its own persisted daily allowance (`scoreDailyLimit`, default 10, editable in
  Settings): a card claims one slot before its scoring call. No slot → that card keeps a null score, stays in the
  queue ordered by posting date, and the next UTC day scores it.
- The Worker records only `{user, purpose, model, tokens_in, tokens_out, cost_micros, at}`. Prompt and response
  bodies are never logged or stored.
- Local development may call Anthropic directly with a key in `.env` (devbox only, never in a build).

### 11.4 Invites and admin
Sign-up is **invite-only**. `bun run admin invite <email>` / `admin plan <email> <plan>` / `admin revoke <email>` call
`/v1/admin/*` with `ADMIN_TOKEN`. No admin web UI.

## 12. Email (P13 only: Workday / SuccessFactors)

- The user connects their mailbox with **IMAP + an app password** (Gmail: 2-step verification on → "App passwords"
  → paste the 16-character password; Outlook/iCloud similar). One settings screen with a step-by-step guide.
- Used only to read verification codes/links from ATS senders, polled every 15 s for up to 10 min while waiting.
  Read-only, `INBOX` only, messages from known ATS sender domains only. Mail text never goes to AI.
- Not found → `needs_you(code_not_found)`; the user pastes the code.

### 12.1 ATS accounts (P13)
- **Open question (#158) — when an account is created.** Prep runs before the user approves, and creating an
  employer account then would sign the user up with employers they never chose. Until the owner decides, a family
  whose form sits behind sign-in (Workday, SuccessFactors) stays `discovered` and gets no card (§7.3); the account
  flow below is implemented but is not triggered during prep.
- When it is triggered (after an approval path exists): email = user's email; password = generated 16 chars, stored
  **encrypted in the database** (so a DB restore recovers accounts).
- Sign-in: one attempt. Failure → `needs_you(login_failed)`. "Email already in use" → `needs_you(account_exists)`
  (never guess or reset a password automatically).

## 13. Phone (P14)

- **Pairing:** desktop Settings shows a QR code containing the relay id, the desktop's public key and a one-time
  pairing secret. The phone (signed in to the same account) scans it, sends its public key, both sides derive a
  shared key (ECDH P-256 → HKDF → AES-GCM, WebCrypto). The user confirms a 6-digit match on both screens.
- **Transport:** phone → `RelayDO` → desktop over its outbound WebSocket. Frames are encrypted end to end; the server
  forwards bytes it cannot read. The desktop answers only the phone allow-list (§15).
- **Screens (read-only):** today's numbers, Ready list, Needs you list, Submitted list, application timeline, Health.
  No approve, no edit, no Live view on the phone.
- **Push:** desktop → `POST /v1/push {kind, count}` → Worker sends Web Push (VAPID, ported `notify/push.ts`).
  Payloads carry counts only ("3 new cards"), never company or job names.
- When the desktop is off, the phone shows "Your computer is offline — last seen …".

## 14. Data model

### 14.1 Desktop SQLite
WAL, `synchronous=FULL`. Refuses to start inside a synced folder (OneDrive/iCloud/Dropbox/Google Drive).
🔒 = AES-256-GCM per value, random nonce, row id as AAD. Lookup fingerprints use HMAC, never plain hashes.

| Table | Key columns |
|---|---|
| `settings` | key, value (json) |
| `search_profiles` | id, titles[], places (json), backfill_days, active |
| `postings` | id, source_slug, fetched_at, posted_at, raw (json), job_id |
| `jobs` | id, ats, tenant, posting_id, apply_url, company_id, title, place, first_seen_at, closed_at — **unique(ats, tenant, posting_id)** |
| `companies` | id, domain (unique), name |
| `applications` | id, job_id (**unique**), state, state_changed_at, score, approved_at, approved_hash, submitted_at, needs_you_reason, attempt |
| `events` | id, application_id?, at, kind, data (json, never answer values) — append-only |
| `facts` 🔒 | key, value, source, updated_at |
| `questions` | text_hmac, kind, fact_key |
| `application_answers` 🔒 | application_id, field_id, label, value, source (fact/bank/guess/writing/user/blank), flagged |
| `documents` 🔒 | application_id, kind (cover_letter/why_us/dossier), body, citations (json) |
| `user_resumes` 🔒 | id, filename, extracted_text, lines_json, uploaded_at — the uploaded resume's text and the lines cover letters cite (PR #26, `0001_rich_blindfold.sql`) |
| `ats_accounts` 🔒 | ats, tenant, email, password, created_at, last_login_at |
| `mail_account` 🔒 | host, user, app_password (P13) |
| `artifacts` | id, application_id, kind (screenshot/trace/confirmation), path (encrypted file), bytes |
| `pacing` | scope (company/ats), key, last_submit_at |
| `plan_cache` | form_signature, plan (json) |

**Key loss (must):** the DB key lives in the OS keychain. Settings → "Export recovery file" writes the key encrypted
with a user passphrase (prompted after onboarding). On a missing/unreadable key the app offers: import recovery
file, or start fresh.

### 14.2 Server AccountDO
`users`, `sessions`, `invites`, `plans` (user → plan, plus the Stripe customer, subscription, status, period end and
cancel flags), `stripe_events` (each Stripe event id claimed once), `quota_claims` (user, application_id, day,
state), `ai_usage` (user, month, tokens, cost_micros), `push_subscriptions`, `pairings` (user, relay id, desktop
pubkey, phone pubkey, created_at, revoked_at). No job or profile data.

## 15. APIs

**Engine (127.0.0.1, bearer token; Zod schemas in `/shared`)**
`GET /api/v1/health` · `GET /api/v1/today` · `GET /api/v1/applications?state=` · `GET /api/v1/applications/:id` ·
`POST /api/v1/applications/:id/approve {answersHash}` · `POST …/reject` · `PATCH …/answers` ·
`POST /api/v1/needs-you/:id/resolve` · `GET|PUT /api/v1/search-profiles` · `GET|PUT /api/v1/settings` ·
`GET|PUT /api/v1/question-bank` · `POST /api/v1/diagnostics` · `WS /api/v1/live` · `WS /api/v1/events`.

**Sign-in, billing and mailbox routes** are declared beside that list in `shared/src/api.ts` so the engine, the web
app and the tests share one declaration:
- `AUTH_ENGINE_ROUTES`: `POST /api/v1/auth/sign-in` · `POST /api/v1/auth/sign-out` · `GET /api/v1/me`.
- `BILLING_ENGINE_ROUTES`: `GET /api/v1/billing` · `POST /api/v1/billing/checkout` · `POST /api/v1/billing/portal`
  (proxy to the server, §11.2).
- `MAIL_ENGINE_ROUTES` (§12): `GET /api/v1/mail-account` (host and address only, never the app password) ·
  `PUT /api/v1/mail-account` (TLS required, `host[:port]`, default port 993) · `DELETE /api/v1/mail-account` ·
  `POST /api/v1/mail-account/test` (opens the saved mailbox read-only; three checks a minute, ten-second timeout,
  one plain sentence).

**Onboarding and recovery routes** are declared once in `shared/src/api.ts` (`ONBOARDING_ENGINE_ROUTES`) so the
engine, the web app and the tests share one list: `GET /api/v1/onboarding` · `POST /api/v1/onboarding/signed-in` ·
`POST /api/v1/onboarding/plan` · `POST /api/v1/onboarding/start` · `GET|PUT /api/v1/facts` ·
`POST /api/v1/resume` · `GET /api/v1/places` · `GET /api/v1/roles` · `POST /api/v1/matches/count` ·
`GET /api/v1/matches/preview` · `GET /api/v1/recovery/status` · `POST /api/v1/recovery/export` ·
`POST /api/v1/recovery/import`.

**Phone allow-list (via relay):** `GET health`, `GET today`, `GET applications`, `GET applications/:id` with answer
values removed.

**Server (`{PUBLIC_ORIGIN}`)**
`/desktop/sign-in` · `POST /v1/desktop/token` · `/sign-in` · `/account` · `POST /account/billing/checkout|portal` ·
`GET /v1/me` · `POST /v1/quota/claim|release` · `GET /v1/billing` · `POST /v1/billing/checkout|portal|webhook` ·
`POST /v1/ai/messages` · `/v1/ai/batches[...]` · `POST /v1/push` · `POST /v1/push/subscribe` ·
`GET /v1/push/config` (public VAPID key) · `POST /v1/pair/start|finish` · `WS /v1/relay` · `/v1/admin/*` ·
`/api/auth/*` (better-auth) · static: `/` landing, `/download`, `/app` PWA.

## 16. Security and privacy (must)

- Engine: loopback only, bearer token, Host/Origin check, authenticated WebSockets, CORS locked to the shell origin.
- Logs, events and diagnostics never contain answer values, resume text, passwords, tokens or mail text — field ids
  and HMACs only. Playwright traces (which contain typed values) are kept only on failure, encrypted, and included
  in a diagnostics bundle only when the user ticks it.
- Diagnostics bundle: built from a whitelist of fields, PII replaced with stable pseudonyms, lists what it removed.
- Server: Google sign-in only, invite-only, rate limits on auth and AI routes, `ADMIN_TOKEN` for admin, secrets only
  in wrangler secrets / GitHub Actions secrets.
- Repo is **public**: GitHub secret scanning + push protection on; gitleaks in pre-commit and CI; fixtures are real
  ATS forms with every personal value replaced by fake data; `docs/research/` and `~/overture-private/` never enter
  the repo (in `.gitignore`).
- Website claim (exact wording): "Your job search lives on your computer. We store your account and plan, never your
  resume, answers or applications. AI requests are processed by Anthropic and never stored by us."

## 17. Observability

- `events` table (append-only) → per-application timeline in the UI.
- NDJSON logs, rotated, 7 days. Masked screenshots per page during fills. Playwright trace on failure only.
- Health screen: last FreeHire poll, jobs found/dropped (with reasons), queue sizes per state, success + captcha
  rate per ATS, AI spend this month, engine and browser memory, server reachability.
- One-click redacted diagnostics bundle (§16).
- Server: Workers Observability logs (no bodies) + the existing Overture spend guards.

## 18. Porting from Overture

Port from **Overture `origin/main` at `0f52307d`** (the local checkout is stale — always use that commit). Copy and
trim; no runtime dependency on the old repo. Keep tests that come with ported code.

| Area | Overture source | Goes to |
|---|---|---|
| ATS readers/fillers | `src/server/dispatch/ats/*`, `src/shared/ats.ts` | `engine/ats/*` (driver-agnostic) |
| Form engine, executor, outcomes, knockout, liveness | `src/server/dispatch/forms/*`, `executor.ts`, `outcomes.ts`, `knockout.ts`, `liveness.ts` | `engine/submit`, `engine/prep` |
| Answer pipeline, writing, grounding, login wall | `src/server/pipeline/{answer-plan,answer-value,application-answers,open-text,grounding,login-wall}.ts` | `engine/prep` |
| Question catalog | `src/server/catalog/question-mapping.ts` | `engine/prep` |
| Identity / dedupe | `posting-identity.ts`, `dedupe-key.ts` | `engine/sources` |
| FreeHire client, places, categories | `src/shared/{freehire,freehire-categories}.ts`, `src/server/jobs/{source,freehire-source}.ts`, `src/server/places/*` | `engine/sources`, `shared/` |
| Onboarding (6 steps) + preferences | `src/web/routes/onboarding{,-resume,-gaps,-targets,-matches}.tsx`, `src/server/onboarding/*`, role taxonomy + pickers | `web/`, `engine/api` (keep the plan step) |
| Resume reader | Overture's Haiku resume reader (onboarding step 2) | `engine/prep` |
| Scoring | `src/server/matching/score.ts`, `judge-input.ts` | `engine/prep` |
| Billing | `src/shared/plans.ts` prices, Overture's Stripe Checkout/portal/webhook code | `shared/plans.ts`, `server/billing` |
| Code extraction | `src/server/inbox/codes.ts` | `engine/mail` |
| Facts | `src/shared/facts.ts` | `shared/` |
| Plans | `src/shared/plans.ts` | `shared/plans.ts` (+ `owner`) |
| Auth | `src/server/auth/{index,session,invites,rate-limit,trusted-origins}.ts` | `server/auth` (drop Turnstile, demo, LinkedIn) |
| AI budgets/batches | `src/server/platform/llm/*` | `server/ai` |
| Durable Object + Worker shell | `workers/app/src/app-do.ts`, `workers/app/wrangler.jsonc` | `server/` |
| Web push, service worker, manifest | `src/server/notify/push.ts`, `src/web/sw.ts`, `public/manifest.webmanifest` | `server/`, `web/` |
| UI | `src/web/routes/{board,ready,review,onboarding*,profile-*,landing}.tsx`, `src/web/components/*`, `DESIGN.md` | `web/` |
| Lint | oxlint config, copy/anti-slop rules, `scripts/check-copy-*` | root |
| **Not ported** | waitlist, admin UI, Fly/Litestream/Docker, send-runner container, Browser Use, inbound mail, Turnstile, catalog sweeps | — |

## 19. Repository

Public GitHub repo **`overture-desktop`**, Bun workspaces:
```
/shell      Tauri (Rust, tauri.conf.json, capabilities, icons)
/engine     api/ core/ sources/ prep/ ats/<family>/ submit/ browser/ mail/ ai/ db/ obs/
/web        React UI: desktop app, onboarding, settings; phone PWA source (built into `server/phone-dist`)
/server     Cloudflare Worker, AccountDO, RelayDO, billing, landing/download/account pages, phone PWA bundle
/shared     Zod contracts, plans, facts, state machine types
/fixtures   PII-free ATS form fixtures
/tests      logic/ e2e/
/docs       SPEC.md, agents/ (issue tracker, triage labels, domain docs) (+ ADRs later)
AGENTS.md  README.md  GLOSSARY.md  DESIGN.md
```

## 20. Testing and CI (must)

- **Logic tests** (`bun test`, fast): identity/dedupe, pacing, state machine incl. crash recovery, grounding,
  pre-submit diff, quota claim idempotency, relay encryption round-trip, guess whitelist.
- **E2E** (Playwright 1.64.1): UI flows against a seeded engine (onboarding, review, needs-you, settings); one
  fixture suite per ATS adapter (read → fill → verify → fake submit); server routes against `wrangler dev`.
- **CI (GitHub Actions, free on public repos):** Linux on every PR: lint, typecheck, logic, E2E, gitleaks, the
  design-scale guard and the billing suite against pinned `stripe-mock`. CodeQL scans JavaScript/TypeScript and the
  Actions workflows on push, pull request and a weekly schedule. Windows + macOS: build installers and run the
  packaged smoke test (launch, engine healthy, migrations found, tray present) only when a pull request carries the
  `desktop-build` label — the final PR of each milestone/batch (`M0`–`M4`) — plus the workflow's own nightly run and
  a manual `workflow_dispatch`.
- **Design guard (must):** `scripts/design-scale-guard.ts` runs in `bun run verify` and scans `web/src` and
  `server/src` (#113, #142). Every text and spacing value must use one of the nine Ember type tokens and the 4px
  scale; a raw `text-[28px]`, `p-[13px]` or literal `font-size` fails the gate.
- **Merge:** squash auto-merge once the single required check `ci-ok` is green. A branch does **not** have to be up
  to date with `main` before merging; the strict up-to-date rule was removed. A push to `main` never cancels its
  running CI run (#134), and the main sweeper dispatches any workflow a `GITHUB_TOKEN` merge skipped, so the main
  run plus the sweeper is the safety net. No `--no-verify`.
- **Local:** format + lint + targeted tests only. Full suites run in CI.
- **Devbox testing:** Linux dev build of the app under a virtual display, and the UI in a browser, against fixtures
  and FreeHire reads only. No real submissions from the devbox.
- **Releases:** tag `v*` → CI builds Windows NSIS + macOS DMG (unsigned for now) → GitHub Release → Tauri updater.
  The installer and updater versions are stamped from the tag (`v0.1.2` → `0.1.2`), not from `tauri.conf.json`
  (#148). Unsigned means: Windows "More info → Run anyway"; macOS right-click → Open.
- **Server deploy:** merge to `main` touching `/server` → `wrangler deploy` to `overture-next` only. Stripe stays in
  test mode.

## 21. Work packages (how the build is split)

**No ticket backlog, no sprints.** The build is 16 large work packages (P0–P15). Each package is owned end to end by one
worker: it reads this spec, ports the Overture code named for it, writes the tests, opens as many PRs as it needs,
runs its skills, watches CI to green and merges. A package is done only when **every item in its "Done when"
column is true**; a worker never declares done on a subset. The risky proofs are the first PR of the package they
belong to, not a separate phase.

Packages run in three waves. Everything inside a wave runs in parallel, up to the devbox's worker capacity.

### Wave 0 — foundation (one worker, first)
| # | Package | Includes | Done when |
|---|---|---|---|
| P0 | Foundation | Bun workspaces skeleton (§19), oxlint/Prettier/copy lint, gitleaks pre-commit + CI, CI workflows (Linux checks; Windows/macOS build jobs as stubs), the `main` ruleset (`ci-ok`, squash) + auto-merge, secret scanning + push protection, vendored skills (§22), `/shared` contracts: Zod API types for every route in §15, Drizzle schema for §14, state machine types and transition table (§6), plans (§11.2), facts | `main` is green; every later package can import its types from `/shared` without inventing any |

### Wave 1 — everything up to approval (parallel, starts when P0 merges)
| # | Package | Includes | Done when |
|---|---|---|---|
| P1 | Desktop shell & packaging | §4.1 shell + Tauri rules, sidecar launch/kill, tray, autostart, notifications, single instance, keep-awake, keychain, updater, Windows NSIS + macOS DMG in CI, packaged smoke test, **proof S3** | Installer from CI runs on the owner's laptop; smoke test green on Windows + macOS runners; **S3 soak pending** until the owner runs it on the laptop (not recorded yet) |
| P2 | Engine core | DB + migrations (shipped as resources) + 🔒 encryption + recovery file (§14.1), state machine (§6) with crash recovery, scheduler, pacing (§10.1), events, every engine route in §15 (handlers may call package stubs), logs, Health data, diagnostics bundle (§16–17) | All §6 and §10.1 logic tests green; every §15 route answers per its Zod contract |
| P3 | Search | FreeHire port (§7.1), places + categories, live count for onboarding, identity resolution + dedupe (§7.2), 30-min poll, re-checks, Health counters, **proof S2** | S2 ≥ 95% identity on 50 real postings (recorded); dedupe logic tests green; jobs from the owner's real preferences appear in the DB |
| P4 | Prep & AI | resume reader, answer plan, question catalog, knockout scan, guess whitelist, writing + grounding + anti-slop, scoring, AI client (server pass-through; direct key in dev), batch handling (§8) | Grounding + whitelist logic tests green; a fixture Greenhouse job becomes a `ready` card with no invented answers |
| P5 | Server | Worker + AccountDO, Google sign-in, desktop token flow (§11.1), invites + admin CLI, `/v1/me`, quota claim/release, AI pass-through + budgets, deploy workflow to `overture-next`, **proof S5** | Quota + AI routes pass E2E against `wrangler dev`; nothing stored beyond §14.2; **S5 pending** until the owner signs in from the desktop against the live workers.dev URL (not recorded yet) |
| P6 | UI: onboarding & settings | Design system port (`DESIGN.md`, components), app frame + navigation, onboarding steps 1–6 (§7.0), Settings (Preferences pickers, daily limit, scoring limit, guess whitelist, account, recovery file, mailbox) | Fresh profile completes onboarding in E2E; screenshots at 1280 and 390 match Overture's screens |
| P7 | UI: review & board | Review card + keys/swipe (§9), board columns, application timeline, Needs you list, Health screen, Live view panel (view only) | Review E2E: approve / edit / reject / remember; Approve disabled with an empty required field |
| P8 | Browser & Greenhouse | Camoufox driver (§10.3) with pinned build, hidden-window rules, screencast, Greenhouse reader + filler + verifier on fixtures, **proofs S1 (owner runs fill-only on the laptop) and S4** | Greenhouse fixture suite green; **S1 pending** until the owner runs the fill-only rehearsal on the laptop (not recorded yet) |
| P15 | Billing | Stripe plans, prices, Checkout and Customer Portal, signed replay-safe webhook, plan-aware `/v1/me` and quota, onboarding plan step, `/account` billing section (§11.2) | Plans and prices match §11.2; a test-mode Checkout changes the plan through the signed webhook; an admin assignment still wins; billing suite green against `stripe-mock` |

**Wave 1 status (2026-12-02):** P0–P8 and P15 implementations have landed on `main` behind green CI. The owner-side
proofs `S1` (fill-only Greenhouse run), `S3` (installer soak) and `S5` (live server sign-in) are **pending**: they stay
open until the owner runs them on the laptop, and no package PR records them. The remaining Wave-1 gate is
**Checkpoint M1** below, run by the owner on the laptop.

**Checkpoint M1 (owner + agent test):** fresh install → sign in → onboarding → real Greenhouse cards from the owner's
preferences → approve moves them to Approved. **Nothing is submitted.**

### Wave 2 — submit, all boards, phone (parallel, starts at checkpoint M1)
| # | Package | Includes | Done when |
|---|---|---|---|
| P9 | Submit | executor (§10.2), pre-submit diff, quota claim, confirmation + `maybe_submitted`, dossier, captcha needs-you, Live view take-over | Diff + crash-recovery logic tests green; **checkpoint M2:** the owner's real Greenhouse applications are submitted after approval, dossier visible |
| P10 | Adapters bundle A | §7.3 bundle A: fixtures (PII-free), reader, filler, verifier, confirmation signal per family | Fixture suite green per family; after P9 merges, one real submission per family by the owner |
| P11 | Adapters bundle B | same, bundle B | same |
| P12 | Adapters bundles C + D | same, bundles C and D | same |
| P13 | Workday + SuccessFactors | adapters, account creation + encrypted passwords, IMAP setup screen + code reader (§12) | Fixture suites green; real submission on two tenants of each — **blocked on the account question in #158** |
| P14 | Phone + website | PWA read-only routes, pairing + E2E relay (§13), Web Push, landing + download page, cut-over runbook to tryoverture.com (not executed) | Owner's phone shows live numbers and receives a push; download page serves the latest installer |

**Checkpoint M3:** every family works on the owner's laptop. **Checkpoint M4:** phone + website live on
workers.dev. Cut-over to tryoverture.com happens only on the owner's explicit go.

## 22. Skills (mandatory per package)

Every worker invokes, through its skill tool, `code-review-and-quality` + `test-driven-development` + its package
skills below, fixes every finding, re-runs until clean, and pastes each verdict in its Verification block
(`AGENTS.md`). Skipping a skill means the package is not done.

| Package | Package skills |
|---|---|
| P0 | `ci-cd-and-automation`, `security-and-hardening` |
| P1 | `tauri-v2` (vendored), `security-and-hardening` |
| P2 | `api-and-interface-design`, `security-and-hardening` |
| P3 | `api-and-interface-design`, `source-driven-development` |
| P4 | `doubt-driven-development` |
| P5 | `security-and-hardening`, `api-and-interface-design` |
| P6, P7 | `frontend-ui-engineering`, `design:design-critique` (+ Overture's vendored `vercel-react-best-practices`) |
| P8–P13 | `debugging-and-error-recovery` (P9 also `doubt-driven-development`, `observability-and-instrumentation`; P13 also `security-and-hardening`) |
| P14 | `security-and-hardening`, `frontend-ui-engineering` |
| P15 | `security-and-hardening`, `api-and-interface-design` (+ `frontend-ui-engineering` for the plan step) |

**Vendored skills** (copied into `.agents/skills/` at a pinned commit with a `skills-lock.json`, like Overture):
`tauri-v2` from `nodnarbnitram/claude-code-extensions` (MIT) · Overture's `vercel-react-best-practices` and
`web-design-guidelines`. Agents test the running desktop app with the Tauri MCP server
(`@hypothesi/tauri-mcp-server`, MIT) against `dev-mcp` debug builds only.

## 23. Known risks (tracked, not blockers)

- macOS is verified only on CI runners (no Mac). Sleep and notification behaviour there is unverified until a Mac exists.
- Camoufox is a pinned beta build; upgrades only after the fixture suite passes.
- FreeHire's keyless API is for personal, non-commercial use. Fine for the owner now; commercial terms must be agreed
  with FreeHire **before** paid users (blocker for billing, not for this build).
- Unsigned installers show OS warnings; signing (~$220/yr) is a later decision.
- iPhone push requires the PWA on the Home Screen (iOS 16.4+).

## 24. Later (not in this spec)

Self-serve sign-up · code signing · executing the cut-over to tryoverture.com · local AI model
option · whole-database backup · demographic answers · reply tracking.
