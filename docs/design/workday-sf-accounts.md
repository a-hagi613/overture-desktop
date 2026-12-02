# Workday and SuccessFactors candidate accounts (#158)

Status: **design for the owner's decision**. No engine behaviour changes with this document. The account building
blocks exist and are tested; what is missing is the consent gate, and that is exactly what #158 asks the owner to
decide.

Owner request (2026-12-02): "look into it more. Ideally we create the account for the users. Maybe use one of the
free open-source libraries online for Workday automation."

**Recommendation: option 2 from #158.** A job at a tenant without an account gets one visible action,
**"Create account and read the form"**. The click is job-level consent to create one account with that employer,
accept its candidate-account terms and read the form. It is not approval to submit: the card is built from the real
form afterwards and approved separately, exactly as today. Nothing is created during search or prep.

The comparison with option 1 is in [§4](#4-when-the-account-is-created).

## 1. Where the code stands today

`docs/SPEC.md` §7.3 has Workday and SuccessFactors jobs stay `discovered` with no card because their forms exist only
inside the tenant's candidate session. #156 / #160 implemented that honestly: the browser read returns
`sign_in_required`, prep records a value-free `prep.signin_required` line and a Health counter, and the application
never leaves `discovered`.

P13 has already landed these pieces:

| Piece | File | What it does |
|---|---|---|
| Password | `engine/src/ats/accounts/password.ts` | 16 chars, lower + upper + digits, ambiguous glyphs removed, unbiased OS CSPRNG |
| Store | `engine/src/ats/accounts/store.ts` | one row per `(ats, tenant)` in `ats_accounts`; email and password sealed per value (AES-256-GCM, row id as AAD); `passwordFor`, `markLogin`, `remove` |
| Sign-up fill | `engine/src/ats/accounts/signup.ts` | fills email + password + confirmation; never clicks; reads `created` / `account_exists` / `login_failed` / `unknown` from visible text |
| Selectors | `engine/src/ats/accounts/targets.ts` | Workday `createAccountPage` (`email`, `password`, `verifyPassword`); SuccessFactors `form[data-careersite-form="register"]` (`email`, `password`, `confirmPassword`) |
| Mail | `engine/src/mail/*` | IMAP + app password, INBOX only, ATS sender allowlist, 15 s poll for up to 10 min, code or link extraction, scripted-IMAP tests; setup screen merged in #58 |
| Live view | `engine/src/submit/live-view.ts` | screencast, take-over, hand-back, per application id |
| Browser | `engine/src/browser/*` | Camoufox, persistent profile, humanised typing, masked screenshots |
| State machine | `shared/src/state-machine.ts` | `login_failed`, `code_not_found`, `account_exists` already exist as Needs-you reasons; `discovered → prepping` is the only exit from `discovered`; approval is only legal from `ready` with the answers hash |

What is missing:

1. **A gate.** `fillAccountSignup` and `readAccountOutcome` have no caller outside tests; nothing records that the
   user asked for this employer account.
2. **The click.** The existing split is deliberate (fill here, the executor clicks). The account flow needs its own
   click step, with the same safety the submit click has.
3. **Verification on the account page.** `codes.ts` reads codes, but nothing feeds one into a tenant's account step.
4. **Outcome vocabulary.** `locked`, `challenge` (robot check), `verify_email` and `password_refused` are not
   classified; `unknown` is treated as `login_failed`.
5. **A symbol in the password.** Workday tenants can require a special character (their admin guide's default is
   "at least 8 characters", but each tenant sets its own rules); the current alphabet is alphanumeric only.
6. **Rate limits and an account surface.** No creation cap, no per-tenant status, no Settings → Accounts view.

## 2. Open-source landscape (checked 2026-12-02)

The landscape is thin and lopsided: Workday has several small tools, most of them personal scripts; SuccessFactors
candidate-site automation does not exist in open source at all. Star counts and last-push dates are from the GitHub
API on 2026-12-02.

### Workday

| Repository | License | Stars | Last push | What it automates | Robustness |
|---|---|---|---|---|---|
| [qbeka/jev-job-search](https://github.com/qbeka/jev-job-search) (`src/accounts/workday.ts`) | MIT | 405 | 2026-12-01 | **Account creation, sign-in, email verification detection, lockout and robot-check classification.** One account per employer, random password in the OS keychain, 3 creations/day, terms acceptance only with explicit consent | **Highest.** Small typed adapter with a page-state machine (`register`/`sign_in`/`verify_email`/`challenge`/`locked`), fake-Workday browser fixture and tests. Its own docs still call account creation experimental and report one tenant taken end to end |
| [feder-cr/Jobs_Applier_AI_Agent](https://github.com/feder-cr/Jobs_Applier_AI_Agent) (AIHawk) | MIT | 32,718 | 2026-12-02 | An agent **prompt/plugin** for Workday (`src/aihawk/plugins/workday.md`): apply manually, click "Sign in with email", create the account with `email`/`password`/`verifyPassword`/`createAccountCheckbox`, never type in `beecatcher`, handle the email code | Useful as documentation, not as a client: the flow is decided by a model, not deterministic code. The account rules it writes (terms, beecatcher, one password, lockout risk) match jev's |
| [HarshadLambate/workday-autofill](https://github.com/HarshadLambate/workday-autofill) | MIT | 5 | 2026-10-30 | Fills the Workday create-account form with email + password + confirmation, then **stops**: the person ticks the terms box, clicks Create Account and enters the emailed code. Also autofills Lever/Greenhouse | New and small, but the account part is the exact human-in-the-loop split we want as a fallback. Python Playwright, tests, PyPI package |
| [felledsequoia/job-application-skill](https://github.com/felledsequoia/job-application-skill) | MIT | 2 | 2026-11-30 | Captured notes from a live tenant: account fields, `beecatcher` honeypot, **React ignores a synthetic `.click()`** on "Create Account" (needs a trusted Playwright click), and `noCaptchaWrapper` is a false captcha signal | Notes, not code; two of the three traps would cost a full attempt without it |
| [AbhishekMandapmalvi/AutoApply](https://github.com/AbhishekMandapmalvi/AutoApply) | MIT | 23 | 2026-04-13 | Portal credential vault, login detection, auto sign-in, Workday apply flow | Medium; Python, keyring-based, but no account-creation safety story |
| [ubangura/Workday-Application-Automator](https://github.com/ubangura/Workday-Application-Automator) | **none** | 78 | 2026-06-19 | Puppeteer fill of the constant contact/education/demographic blocks | Archived by its author, superseded by a closed extension. **Reference only** (no licence) |
| [raghuboosetty/workday](https://github.com/raghuboosetty/workday) | **none** | 32 | 2024-04-18 | Selenium: opens a Workday URL and fills pages from `profile.yaml`, waits 60 s for the person to fix errors | Personal script, no licence. **Reference only** |
| [simonfong6/auto-apply](https://github.com/simonfong6/auto-apply) | MIT | 31 | 2019-08-28 | Selenium bot for Greenhouse/Lever/Workday/Jobvite | Dead since 2019; Workday's flow has changed |
| [leopu00/job-hunter-team](https://github.com/leopu00/job-hunter-team) | MIT | 54 | 2026-12-01 | Workday reader only; **explicitly refuses to create accounts or accept terms**, parks the job and names the reason | Good evidence of the blocker, not a solution |
| [wera-jobs/wera-extension](https://github.com/wera-jobs/wera-extension) | **proprietary** | 0 | 2026-12-01 | Browser extension that fills the account email/password but never presses the button or ticks terms | **Cannot copy** |
| [Pickle-Pixel/ApplyPilot](https://github.com/Pickle-Pixel/ApplyPilot) | **AGPL-3.0** | 1,871 | 2026-03-08 | LLM agent + Playwright, any site, full form navigation and submission | **Reference only** (AGPL) |

Cross-cutting facts these tools agree on:

- The account step sits **inside the apply flow**: postings/apply → "Apply Manually" → "Create Account/Sign In" →
  create form (`email`, `password`, `verifyPassword`, `createAccountCheckbox`, `createAccountSubmitButton`).
- `beecatcher` is a hidden honeypot; typing in it marks the session as a bot.
- "Create Account" is a React button: a synthetic `.click()` does nothing; it needs a trusted click.
- `noCaptchaWrapper` on the page is a wrapper name, not a challenge; a real check is an embedded
  recaptcha/hcaptcha/turnstile frame.
- Sessions do not last (one report: under an hour), so signing in again before a later submit is the norm.
- Accounts are per employer/tenant; nothing carries across tenants.

### SuccessFactors

No open-source project automates the SuccessFactors candidate site: no account creation, no register form, no
apply flow. Searches for `successfactors` + automation return SAP's own enterprise SDKs and samples
([SAP/cloud-sdk-js](https://github.com/SAP/cloud-sdk-js), Apache-2.0; the SuccessFactors MCP server; HR-side
extensions) — all of them talk to the HR system's OData/SAML APIs as an employee or administrator, **not** to a
tenant's career site as a candidate. A resume screener
([sunnypatell/ats-screener](https://github.com/sunnypatell/ats-screener), MIT) parses resumes and is unrelated.

Consequence: the SuccessFactors account flow must be built and tested by us from recorded fixtures. There is
nothing to copy, and nothing to compare against, which is a reason to keep its first version narrow.

### Workday CXS clients

CXS is the public JSON the career site itself uses (`POST /wday/cxs/<tenant>/<site>/jobs`,
`…/job/<path>`). There is no maintained standalone CXS client library; tools inline the two calls
(`HarshadLambate/workday-autofill` does). Overture already has a typed CXS reader
(`engine/src/ats/workday/reader.ts`) used for live checks and descriptions. **CXS does not expose the application
form or the account step**, so it cannot replace the browser read; this matches what #160 found live.

## 3. Public documentation

### Workday candidate home

- The employer chooses whether an account is required. Workday's admin guide recommends ticking **Require Candidate
  Home Account**; when it is not ticked, Workday instead ticks **Enable Candidate Verification Email** to restrict
  application data to the candidate. So "no account" does not always mean "no email verification".
  ([Steps: Set Up Candidate Home Accounts](https://doc.workday.com/admin-guide/en-us/human-capital-management/recruiting/career-sites/gtv1538650489786.html))
- The account is created on the tenant's own create-account page: email, password, **Verify New Password**, a terms
  and privacy checkbox, then **Create Account**; Workday emails a verification link that must be opened.
  ([University of Virginia applicant guide](https://hr.virginia.edu/sites/default/files/PDFs/Workday/REC-Applicant%20Process%20External.pdf), [Roche application guide](https://careers.roche.com/global/en/your-application))
- Password rules are set per tenant under **Manage External Accounts**; Workday's admin guide gives an account
  minimum of 8 characters, and tenants can add classes (the live notes above report special + upper + numeric +
  alphabetic). A password one employer accepts can fail at another.
- Lockout is real: employer help pages describe a **30-minute lock after 5 failed sign-ins**, and the admin can
  lock or reset accounts in bulk. One attempt per run is the safe ceiling.
- The candidate home is tenant-wide, so one account covers every job at that employer.

### SuccessFactors

- Candidates reach **Create an Account** from the career site's sign-in page. Completing it creates the candidate
  profile; the account is activated by an emailed link, and tenants can additionally turn on a **one-time password
  (OTP)** at sign-in and/or at account creation.
  ([SAP Learning: describing Recruiting](https://learning.sap.com/courses/sap-successfactors-recruiting-candidate-experience-administration/describing-sap-successfactors-recruiting), [SAP KBA 2595931](https://userapps.support.sap.com/sap/support/knowledge/en/2595931), [SAP KBA 3015359](https://userapps.support.sap.com/sap/support/knowledge/en/3015359), [Altaflux OTP overview](https://altaflux.com/blog/one-time-password-otp-for-sap-successfactors-recruiting))
- Email verification is configurable and, on some tenants, can be disabled; the activation link or OTP is the
  normal path.
- "Apply without an account" exists as a **partner add-on** (SIMPLERIX quick\*apply), not as a native switch, so it
  cannot be relied on. ([SAP Discovery Center mission 4271](https://discovery-center.cloud.sap/missiondetail/4271/))
- Registration pages are Career Site Builder pages: the field set is tenant-configured, so the reader must find
  labelled controls at runtime rather than assume the fixture's three fields.

## 4. When the account is created

**Hard rule: never before the user approves that job.** The account is real, in the user's name, with the user's
email, at an employer they chose. It must never be a side effect of searching, prepping or scoring.

### Option 1 — card first, account after approval

Build the card from the public posting plus the "standard" Workday/SF questions, mark it "more questions after
sign-in", approve, then have the executor create the account, read the form, and send any new question to Needs you.

Three problems, in order of weight:

1. **It breaks the approval contract.** §9 and §10.4 promise that the user approves exactly what is sent, and the
   pre-submit diff refuses anything else. A card built from guessed standard questions is not that form. The user
   would approve a form that does not exist yet.
2. **The state machine has no re-approval loop.** New questions after approval would arrive in `needs_you` from
   `filling`; `needs_you` may only return to its prior state, answers would change, and approval is only legal from
   `ready` with a hash of what the user saw. Supporting option 1 means new transitions and a second approval of the
   form the user has now seen — which is option 2, with an account already created and the card built late.
3. **It spends the irreversible step first.** The account is created inside the submit path; if the tenant then asks
   for a code, a captcha or a new question, a real account exists for an application that may never be sent.

### Option 2 — "Create account and read the form" (recommended)

The job is shown (see [§4.1](#41-where-the-action-lives)) with one action. The click means: *act on this job — create
one account with this employer, accept its candidate-account terms, read the form*. It does **not** approve any
answer and does **not** submit anything. The flow then:

1. Re-checks the posting is live and belongs to the tenant.
2. If an account already exists for `(ats, tenant)`, signs in once and reads the form instead — no new account.
3. Otherwise records the consent, generates and **stores** the password, opens the tenant's apply flow, fills the
   create form, ticks the terms box **only because the consent said so**, passes any robot check to the user, clicks
   Create Account (a trusted click — the React button ignores synthetic ones), completes email verification through
   the user's IMAP, then reads the real form.
4. Builds the card from the real questions, with the normal knockout scan, answer plan and score. From here the job
   is an ordinary card: review, approve, and the executor submits it later.
5. Any point that needs a person (captcha, code not found, terms not accepted, account exists, unexpected page)
   shows Live view on that job and leaves it `discovered`. Nothing is half-approved. A network error or timeout
   **before the click** is its own outcome: the row is removed, the job stays `discovered`, and a new click may retry
   after the cooldown. It is never classified as `account_exists`, and the evidence kept is the step and the outcome,
   never the page text.

Why it wins:

- The card contains the tenant's real questions, so the approval contract and the pre-submit diff keep working
  unchanged.
- The irreversible step happens only for a job the user picked, with one explicit confirmation, and only once per
  tenant.
- It reuses the existing machinery: `sign_in_required` jobs already exist and are already counted; the account
  blocks are already written and tested; Live view already works per application id; the persistent browser profile
  may carry the new session into the read.
- **No new transition.** The application stays `discovered` while the account is made and the form read, then enters
  `prepping` through the existing edge when the card is built.
- Later jobs at a tenant that already has an account need no action at all: prep may sign in during prep, which
  creates nothing.

Cost: one visible surface for these jobs, a consent record, and a flow runner. That is the honest price and it is
smaller than option 1's state-machine surgery.

### 4.1 Where the action lives

The Board's lanes are fixed by §9, and `discovered` jobs are deliberately invisible today. The smallest honest
surface is a **"Waiting for an account"** lane on the Board (or a named section above it) listing only jobs whose
read returned `sign_in_required`. Each row is the public posting (company, title, place, link) plus:

- which employer account it needs, and the email that would be used (from Settings → Account);
- the action **Create account and read the form**, with a checkbox "I accept \<Employer\>'s candidate-account terms
  and privacy notice" and links to both;
- **Sign in myself instead**, which opens the tenant in Live view and keeps nothing (the fallback, and the path for
  an existing account);
- a short line saying nothing is submitted and no card exists yet.

Rows at a tenant whose account exists never appear here; their jobs are prepped normally. A row the user never acts
on stays `discovered` forever, exactly as today: no card, no account, counted on Health. The action is the only way
in.

This needs a spec change (§7.3 and §9). This document proposes it; feature PRs do not edit `docs/SPEC.md`.

### 4.2 The consent record and the claim

- One `events` row on the `discovered` application: `kind: "account_consent"`, data
  `{ats, tenant, jobId, termsUrl, at}` — no email, no password, no posting text. It is the audit record, not a lock.
- **The atomic claim is the `ats_accounts` row.** Its existing unique `(ats, tenant)` index means exactly one
  creation attempt can exist per tenant: the flow inserts the row (with the sealed password) before it types
  anything, and a second request loses that insert instead of starting a second creation. No new table, no new
  index, no migration.
- Single use: one consent authorises one attempt. A retry after a failure needs a new click, because the user may
  not want a second attempt after seeing what happened. The row is removed on a failure after the claim that happened
  before the tenant could have created anything (page not found, terms not ticked, robot check unsolved before the
  click); it is kept on `unknown` and on any post-click failure, because the account may now exist with that
  password.
- The flow takes the consent as a required argument; a missing or mismatched consent is a typed error and the
  browser is never opened.
- No column is added, so §14.1 does not change; `createdAt` and `lastLoginAt` already carry what Settings shows.

### 4.3 Interface contract

The action is one state-changing endpoint plus an additive read on the existing application detail. Nothing the
client sends decides which tenant, email or password is used: the tenant and family come from the job row, the email
from Settings → Account, the password from the generator.

```
POST /api/v1/applications/:id/account
body: { "consent": "create-account", "acceptTerms": true }
```

| Result | When |
|---|---|
| `202 { state: "creating" }` | the consent was claimed and the flow started |
| `409 account_not_discovered` | the application is not `discovered` (already has an account, a card, or a state) |
| `409 account_exists` | `ats_accounts` already has this tenant and no flow is running; the body names the two choices (save password, reset in Live view) |
| `409 account_in_flight` | the creation for this tenant is running (the row exists and the flow owns it) |
| `422 terms_not_accepted` | `acceptTerms` is not true; nothing ran |
| `429 account_rate_limited` | 3 accounts/day, 10 attempts/day, 1/tenant/day or the cooldown; `Retry-After` is set |

- **The claim is atomic and needs no new index.** The insert into `ats_accounts` (unique by `ats, tenant`) is the
  claim; a duplicate request — including a client retry — loses that insert and gets `409 account_exists` or
  `409 account_in_flight` instead of starting a second creation. The client never has to manage a key, and the
  intent is stable by construction (one account per tenant, ever).
- **The consent event is an audit record**, written in the same transaction as the claim, so a crash cannot leave a
  claim without evidence or an audit row without a claim.
- **Errors are typed codes**, not prose, and carry no email, tenant secrets or page text. The UI turns them into the
  copy above.
- **The read is additive**: `GET /api/v1/applications/:id` gains
  `account: { state: "none" | "creating" | "needs_person" | "ready" | "exists", employer, email, reason? } | null`,
  so the row and Settings can show progress without a second endpoint. `reason` reuses the existing Needs-you
  vocabulary (`code_not_found`, `login_failed`, `account_exists`, `captcha`).
- **The page is untrusted input.** The tenant's visible text is classified by the known patterns and never used to
  decide an answer, a password or an email; an unknown page is `needs_person`, not a guess.
- **Desktop only.** The action is not on the phone allow-list (§13 is read-only) and is authorised like every other
  mutating local route; the terms checkbox is never pre-ticked.
- **No screenshot or trace of the account flow** is written to `artifacts`; Live view is ephemeral, and a
  verification page can print the user's email back as text. Page URLs and mail text are never logged — a
  verification link is a bearer token.

## 5. Credentials

- **One generated password per tenant, never shared.** 16 characters, lower + upper + digit + one symbol
  (`!@#$%^&*-_=+?` set, no glyphs a tenant prints alike). The symbol is new: Workday tenants may require a special
  character, and the current alphanumeric generator would be refused. A tenant that still refuses the password is a
  person problem, not a retry loop.
- **Stored before it is typed.** The seal (`ats_accounts`, AES-256-GCM, row id as AAD) happens first, so a crash
  after the click cannot lose the only copy of a password that may now be live.
- **Never shown, never logged, never sent to AI.** Not in events, dossiers, diagnostics, traces or notifications.
  Screenshots of the account step use the masked capture (`input, textarea, select` masked). Settings → Accounts
  shows employer, email, created date and last sign-in only.
- **Outcomes and the row:**
  - `created` → keep.
  - `account_exists` → **remove** the just-generated row: that password was never the account's, and keeping it
    would invite a wrong sign-in attempt.
  - `login_failed`, `password_refused`, `unknown` → **keep** the row (the account may exist with that password) and
    stop for the person. Never try a second password.
  - a failure **before the click** (page not found, terms not ticked, robot check unsolved, posting closed) →
    **remove** the row: the tenant cannot have created anything, and the next click gets a clean attempt.
- **Deleting an account** in the app forgets the row only; it does not delete the employer account (the user may
  still want it). Copy says so.

## 6. Email verification through the user's IMAP

Reuse P13's mail seam unchanged:

- after the create click, poll every 15 s for up to 10 min, `INBOX` only, messages from the ATS sender allowlist
  only (`myworkday.com`, `myworkdayjobs.com`, `ns2cloud.com`, `sapsf.com`, `successfactors.com`, …);
- a verification **link** opens in the same browser context **only when the message came from an allowlisted ATS
  domain and the link's own host is on that allowlist**; otherwise it is shown to the user to open, never followed;
  a **code** is typed into the tenant's code field;
- not found within 10 min → the action asks for the code in its panel (or the user opens the link in Live view) and
  leaves the job `discovered`; the account row stays, because the account already exists;
- with no mailbox connected, the action goes straight to that paste-or-open-Live-view step and links Settings →
  Mailbox; nothing is guessed;
- mail text never goes to AI, is never stored, and is never written to an event.

Tenant variants: Workday sends a link; SuccessFactors sends an activation link and, where the tenant enabled OTP,
a code that may also be asked at each sign-in. The executor uses the same reader for a sign-in OTP; a missing code
becomes `needs_you(code_not_found)` exactly as §12 says.

## 7. Captcha and robot checks

- Detect a **real** challenge: an embedded `recaptcha`/`hcaptcha`/`turnstile` frame or a challenge title. Do not
  treat `noCaptchaWrapper` as one.
- **During the account action** (no card exists yet, so there is no `needs_you` state to enter): the page goes to
  **Live view** on that job, says what to do in one plain sentence, and waits a bounded 10 minutes. If the user does
  not finish, the job stays `discovered`, the account row stays, and Health counts it — no card, no retry loop. The
  action panel and Settings → Accounts both show "needs you: robot check".
- **After the account exists**, a challenge during a later sign-in is the case §10.5 already covers: the executor
  parks the application in `needs_you(captcha)` and keeps the page for Live view take-over.
- The engine never solves, outsources or works around a challenge, and never retries a challenged creation
  automatically.

## 8. Rate limits, existing accounts, resets

**Creation limits**

- At most **3 new accounts per UTC day**, **10 creation attempts per UTC day** (counted from consent events), and at
  most **1 per tenant per day** (the jev project's cap for accounts; it is a good one).
- One creation at a time (one apply browser), with at least **2 minutes** between two creations.
- The counters are derived from durable rows and events (account `createdAt`, consent events), not memory, so a
  restart cannot reset them.
- Only from a job action, single-use consent; never from search, prep, a scheduler wake or a retry.
- Re-check the posting is live first; never create an account for a closed posting.
- Sign-in during prep or submit: **one attempt**, then stop. Workday locks after five failed attempts in 30 minutes,
  so a second automatic attempt is never worth the risk.

**A sign-in that fails**

- During prep (no card yet): the job stays `discovered`, the account shows "sign in again" in Settings → Accounts and
  in the job's action panel, and Health counts it. No `needs_you` card is invented for a job the user has not
  approved.
- During a submit (a card exists): `needs_you(login_failed)` exactly as §12.1 says, with Live view to sign in again.
- Never a retry loop and never a password guess in either case.

**The account already exists**

- Local row → sign in with the stored password; never create.
- The tenant says the email is in use → do not guess and do not reset. The job says "Account already exists" with
  two choices: *I know the password* (typed into a sealed field, one sign-in attempt, stored on success) or *Reset it
  myself* (Live view; the IMAP reader can fetch the reset link). This matches §12.1's `account_exists`.
- A user who already had the employer account keeps it; Overture only adds accounts where there are none.

**Password reset**

- Never automatic, never a side effect of a failed sign-in.
- Settings → Accounts → *Reset password* starts a user-initiated action: open the tenant's forgot-password page,
  read the link or code through IMAP, set a newly generated password (or one the user types), and store it only after
  the tenant confirms. One attempt.
- If the user resets on the tenant's own site, Settings offers *Save password* (sealed, never displayed again).

## 9. What can be reused, and under which licence

The repository has no `LICENSE` file, so adding third-party source needs a notice and the owner's call. The safe
default for this package is **re-implement from the documented behaviour and cite the source**, not copy files.

| Source | Licence | May we copy? | What we take |
|---|---|---|---|
| qbeka/jev-job-search `src/accounts/workday.ts` | MIT | Yes, with the MIT notice | The page-state vocabulary (`register`, `sign_in`, `verify_email`, `challenge`, `locked`, `elsewhere`), the selectors (`createAccountCheckbox`, `createAccountLink`, `SignInWithEmailButton`, real captcha frames), one-attempt sign-in, 3/day cap, "account exists → never guess" |
| HarshadLambate/workday-autofill | MIT | Yes, with the MIT notice | The create-account fill sequence and the deliberate human steps (terms, code, captcha) |
| felledsequoia/job-application-skill (notes) | MIT | Yes, with the MIT notice | Trusted-click requirement, `beecatcher` honeypot, `noCaptchaWrapper` false positive |
| feder-cr/Jobs_Applier_AI_Agent Workday plugin | MIT | Yes, with the MIT notice | Flow description and field names; not its model-driven control |
| AbhishekMandapmalvi/AutoApply | MIT | Yes, with the MIT notice | Credential-vault and login-detection ideas; we already have a sealed store |
| leopu00/job-hunter-team | MIT | Yes, with the MIT notice | The refusal copy and the "park the job" pattern |
| ubangura/Workday-Application-Automator, raghuboosetty/workday | none | **No** | Reference only |
| wera-jobs/wera-extension | proprietary | **No** | Reference only |
| Pickle-Pixel/ApplyPilot | AGPL-3.0 | **No** | Reference only |
| SAP/cloud-sdk-js, SuccessFactors MCP | Apache-2.0 | Yes, but not applicable | Employee/admin HR APIs, not candidate career sites |

Our own reusable pieces: password generator, sealed store, sign-up fill, outcome classifier, IMAP code reader, Live
view, masked screenshots, persistent profile. The work is the gate and the flow around them.

## 10. Tests: fixture-only, never a real account

The rule is absolute: **no test creates an account on a real tenant, and nothing is ever submitted from the devbox
or CI.** Real runs happen only on the owner's laptop.

Existing coverage (`tests/logic/accounts.test.ts`): password shape and ambiguous glyphs, 16-char length, sealed
round-trip and in-place replacement, login/removal, outcome classification including the "exists beats login failure"
case, and Camoufox fills of both fixture account pages.

New fixtures, recorded from public pages and sanitised (fake tenant and company names, no personal data, structure
and `data-automation-id`/`name` preserved):

- Workday: `account-verify.html` ("check your email" step), `account-exists.html`, `account-locked.html`,
  `verify-code.html`, and an `account-done.html` the fixture redirects to after a fake Create Account click.
- SuccessFactors: `register-sent.html` (activation link sent), `register-exists.html`, `otp.html`.

The fixture servers may answer a fake `POST /register` and record it, but only a test that clicks the button itself
reaches it; no test asserts a real submission.

Test-first order for the follow-up engine PR:

1. **Gate** — creation refuses without a consent for that job/tenant; a consent for another job or tenant is
   refused; a second use of the same consent is refused. These fail before the gate exists.
2. **Ordering and claim** — the password is sealed (and the row inserted) before the page opens; no page call happens
   when the gate refuses; a concurrent second claim loses the unique insert.
3. **Outcomes** — `created`, `account_exists` (row removed), `login_failed`/`unknown` (row kept), `password_refused`,
   `locked`, `challenge` (Live view asked, no retry), and a pre-click failure removing the row.
4. **Verification** — a scripted IMAP conversation supplies a link and a code; a link whose host is outside the
   allowlist is shown, not followed; a missing code asks the user and leaves the job `discovered`.
5. **Limits** — the 4th creation in a day, the second at one tenant, and a creation inside the cooldown are all
   refused without touching the browser; the caps are rebuilt from rows after a restart.
6. **No leaks** — the password appears in no event, log line, dossier or JSON; no artifact row or screenshot is
   written; the account block never carries the password; masked capture used where any screenshot exists.
7. **Fixtures only** — a non-fixture host is refused by the flow's test guard; every fixture records zero real
   submissions.
8. **Contract** — the endpoint answers `202`, `409 account_not_discovered`, `409 account_exists`,
   `409 account_in_flight`, `422 terms_not_accepted`, `429` with `Retry-After`; a duplicate POST loses the claim;
   the detail read exposes the `account` block and no error body carries an email.

Browser suites stay gated on `camoufoxBuildInstalled()` and run one spec at a time with `--workers=1` through
`heavy`. Each test asserts an observable outcome (the row, the job state, the HTTP code, the request count), never
the order of internal calls, so a refactor of the flow does not rewrite the suite.

## 11. Rollout, in slices

1. **This document.** No behaviour change.
2. **Engine: the gate and the flow** (label `high-risk`): consent event, `createTenantAccount` orchestration,
   extended outcomes, symbol password, creation limits, IMAP verification, fixtures and tests. Still no UI, so it
   cannot run without a consent a UI has not yet written — the gate is the only entry.
3. **UI: the surface** (Board lane / section, the action dialog, Live view for the account step, Settings →
   Accounts with employer, email, created, last sign-in, reset and forget).
4. **Real rehearsal on the owner's laptop**: two tenants of each family, one account created, one form read, no
   submission; then the P13 "Done when" real submissions.

The spec edits for the wave-end PR: §7.3 (a job at a tenant without an account is shown with the action), §9 (the
extra lane or section), §12.1 (consent-gated creation, reuse, outcomes, sign-in during prep), §8 (prep may sign in
with a stored account; it never creates one), §15 (the account action and the additive `account` block). §14.1 needs
no change.

## 12. Risks and open questions

- **Employer terms.** Automating account creation may breach some employers' site terms. Mitigations: only on an
  explicit per-job click, one account per employer, no scraping at scale, a manual path always available, and the
  consent copy naming the terms. The owner should accept this posture explicitly.
- **Session lifetime.** Sessions expire (under an hour in one report), so the stored password is what makes repeat
  submissions possible; losing the DB key means losing the accounts, which is why the recovery file exists.
- **Tenant variability.** Workday versions (`wd1`…`wdN`), SF Career Site Builder field sets, OTP on some tenants and
  not others. The flow reads controls at runtime and fails closed (person) on anything it does not recognise.
- **Verification mail deliverability.** Allowlist + 10-minute wait + paste fallback. Never widen the allowlist to
  "any sender".
- **Lockout.** One sign-in attempt per run, never a retry after a refusal, and an account status shown in Settings.
- **No SuccessFactors reference implementation.** Its flow is the least proven part; keep its first version to the
  fixture pages and the two-tenant rehearsal.
- **Open question for the owner:** is a Board lane acceptable, or should the action live in Settings → Accounts
  ("add an employer account")? The lane is lower friction and matches "create it for the user"; Settings is a
  smaller spec change but hides the job until the user goes looking.
