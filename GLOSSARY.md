# Overture Desktop

A desktop app that finds jobs for one person, prepares every application and submits each one only after the person
approves it, and shows its work. These are the words for what it does, used exactly in code, copy, issues and commits.
`docs/SPEC.md` is the product reference; this file defines the vocabulary.

## The product

**Posting**:
One row returned by FreeHire, an open job an employer published on an ATS.
_Avoid_: job, listing, role (as the object)

**Job**:
The canonical identity of one opening, `(ats, tenant, posting_id)`. Many postings can map to one job, and a job gets
at most one application, forever.
_Avoid_: posting (for the identity), opportunity

**FreeHire**:
The only job source. Its keyless search API returns postings; Overture resolves each apply URL to the employer ATS.
_Avoid_: job board API, provider, scraper

**Match score**:
A 0–100 fit between a job and the person's resume and Targets, with two or three short reasons. Strong is 85–100,
Good 70–84 and Possible 50–69; a score under 50, or any blocker, hides the job.
_Avoid_: rating, fit score, ranking points

**Targets**:
What the person wants: roles (FreeHire categories plus optional title words), places (FreeHire place ids) and
employers to exclude. Roles and places are the only hard filters; work mode is never a hard filter.
_Avoid_: preferences, filters

**Fresh-jobs pull**:
A FreeHire search that brings in postings opened since the last pull. The first run backfills 7 days; the engine then
polls at start and every 30 minutes. `/jobs/changes` feeds re-checks, never closures.
_Avoid_: sync, scrape, refresh

**ATS family**:
One applicant-tracking system whose forms Overture can read, fill and confirm (Greenhouse, Lever, Ashby, …).
_Avoid_: provider, vendor, board

**Adapter**:
The code for one ATS family: reader, filler and verifier. It is driver-agnostic and runs against fixtures.
_Avoid_: connector, integration

## On the computer

**Shell**:
The Tauri app window on Windows and macOS. It holds the tray, notifications, updater and keychain, spawns the engine
and carries no business logic.
_Avoid_: frontend, client

**Engine**:
The Bun process on the person's computer that does all the work: search, prep, review state, submit, mail, AI and the
local API. It listens on loopback only.
_Avoid_: backend, server, worker

**Card**:
The review screen for one ready application. One card at a time, approved by a person.
_Avoid_: item, ticket

**Apply browser**:
The hidden, human-like Camoufox window on the person's computer that fills a form. It is on-screen behind the app
window, never minimised or off-screen.
_Avoid_: cloud browser, remote browser, rental

**Live view**:
The panel that streams the apply browser's screen over the authenticated socket while it is open. The person can
take over the page and hand it back.
_Avoid_: remote desktop, screen share

## Applying

**Application**:
One effort to apply to one job on the person's behalf, from preparation to the employer's final answer.
_Avoid_: submission, job (as the object)

**Status**:
Where an application stands inside Overture: discovered, prepping, ready, approved, queued, filling, verifying,
submitting, submitted, confirmed, needs_you, maybe_submitted, rejected or closed.
_Avoid_: state, progress

**Ready**:
An application Overture has fully prepared that waits for the person's Approval before anything is sent. Also the
destination that lists them.
_Avoid_: pending, draft, awaiting approval

**Approval**:
The person pressing Approve, then Send, on a Ready application. It freezes the exact job, resume file, answers and
letter that will be sent, and is consent for that one application. It can be undone until sending starts, and
anything that changes the plan returns the card to Ready with what changed.
_Avoid_: confirmation, sign-off, go-ahead, auto-apply (nothing is sent without one, §2)

**Queued**:
The status after Approval and before sending: the application waits for its slot under the per-company, per-ATS and
daily pacing rules.
_Avoid_: scheduled, approved-for-send

**Skip**:
The person withdrawing a Ready or Approved application instead of sending it. It leaves the board and never adds the
employer to the excluded-employer list.
_Avoid_: reject, dismiss

**Needs you**:
The label on anything blocked on the person's answer: a new required question, a captcha, a missing code, a failed
sign-in, a changed form or an unavailable quota. A Ready card is labelled Ready, not Needs you.
_Avoid_: action required, blocked, review item

**Couldn't apply**:
An application that was not sent, or whose sending could not be confirmed. It never uses one of the person's
applications.
_Avoid_: failed (in copy), error

**Pre-submit diff**:
The comparison between what is on the page and what was approved. Any difference stops the submit and returns the
card to Needs you.
_Avoid_: validation, check, QA pass

**Pacing**:
The per-company, per-ATS and daily limits that space real submissions. "Day" uses the person's time zone; times are
stored in UTC.
_Avoid_: throttle, rate limit

**Dossier**:
The immutable record of exactly what one sent application said: every field, the files, the screenshots and the
confirmation.
_Avoid_: snapshot, receipt, log

## The person's facts

**Fact**:
Something true about the person that answers application questions, such as work authorisation or notice period.
Shown in the app as a saved answer.
_Avoid_: Answer Bank, Memory Base

**Guess**:
An answer Overture is allowed to make from a short whitelist ("How did you hear about us", preferred-name format,
"Are you 18 or older"), always flagged ⚠️ on the card. Nothing sensitive is ever guessed.
_Avoid_: inferred answer, assumption

**Derived answer**:
An answer that code builds from a saved Fact or a Target: a city, region and country combined, a US-state check, or a
country, workplace or relocation choice. It is recorded with its basis and never adds a Fact the person did not give.
_Avoid_: computed answer, inference

**Question catalog**:
Every application question Overture has seen, shared across users without their answers, each linked to the Fact that
answers it.
_Avoid_: question bank (that is the person's saved answers)

**Knockout flag**:
A rule-detected blocker such as citizenship, clearance, relocation or a licence, shown ⚠️ on the card. It never skips
a job by itself.
_Avoid_: disqualifier, red flag

**Grounding**:
The rule that every factual sentence in a cover letter cites a resume line, and an uncited one is deleted.
_Avoid_: citation check, fact check

**Excluded employers**:
Companies Overture never applies to for this person, starting with the current employer.
_Avoid_: blocklist, never-apply list, skip list

## Data and safety

**Recovery file**:
The export of the database key, encrypted with a person-chosen passphrase. On a missing key the app offers to import
one, or to start fresh.
_Avoid_: backup, export, key dump

**Diagnostics bundle**:
The one-click archive built from a whitelist of fields, with personal data replaced by stable pseudonyms, listing what
it removed.
_Avoid_: support log, debug dump

**Event**:
One append-only row recording a state change or a notable action. Events never hold answer values, resume text,
passwords, tokens or mail text.
_Avoid_: log entry, audit row

**Health**:
The screen (and data) showing the last FreeHire poll, jobs found and dropped with reasons, queue sizes, success and
captcha rates per ATS, AI spend and server reachability.
_Avoid_: dashboard, metrics page

## Accounts and plans

**Server**:
The small Cloudflare Worker that holds the account, plan, usage counts, AI pass-through and the encrypted relay for
the phone. It stores no job, resume, answer or prompt content.
_Avoid_: backend, cloud app

**Phone app**:
The read-only PWA served by the server. It shows progress over the relay and cannot approve, edit or open Live view.
_Avoid_: mobile client, companion app

**Relay**:
The end-to-end encrypted path from the phone to the desktop: the server forwards bytes it cannot read.
_Avoid_: tunnel, proxy, bridge

**Pairing**:
The one-time QR-code exchange that gives the phone and desktop a shared key, confirmed by a six-digit match on both
screens.
_Avoid_: linking, login, setup

**Plan**:
What the account is allowed: trial, week, month or owner, each with an application grant and a daily cap. The owner
assigns a plan by admin command; there is no payment step in the app.
_Avoid_: subscription, tier, package

**Applications left**:
How many more applications the plan allows; one is used only when an application is confirmed sent.
_Avoid_: credit, allowance, quota

**Quota claim**:
The server call, made right before a submit, that reserves one application. It is idempotent per application, and no
claim means no submit.
_Avoid_: reservation, debit

**AI work**:
Any step that calls the Anthropic API: scoring, preparation, form reads, resume reading, writing and email
classification. It pauses when the account has no applications left while the spend gate is on.
_Avoid_: paid work, compute, usage

## Never in anything a person can read

`Hold`, runner, lease, provider, dispatch, attempt, ledger, credit, CAPTCHA (say the captcha), workspace, Job Board
(say Board), Answer Bank, Memory Base, Live Tab, cloud browser, browser rental.
