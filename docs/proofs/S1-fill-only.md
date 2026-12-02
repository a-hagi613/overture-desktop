# Proof S1 — fill-only on real Greenhouse forms

The proof the spec asks for (§21, P8): **real, currently open Greenhouse forms are filled correctly up to, never
through, Submit.** The devbox rehearsal runs the P8 filler against live boards with a fake profile; the owner runs
the same command on the laptop with their own profile for the recorded S1 proof.

Nothing is ever submitted. The rehearsal

- installs a page guard that counts and cancels any click on a submit control and any form submit;
- blocks every non-GET request to a Greenhouse host, so an apply POST can never leave the machine;
- checks the guard after every form and reports any submission attempt as a failure.

Resume uploads go to the board's own S3 bucket, not to a Greenhouse host, so the upload still works.

## Every family: `bun run ats:verify`

M3's checkpoint is every supported family, not only Greenhouse. The same fill-only rehearsal is available as
`bun run ats:verify`, which reads the form through the engine's own reader, fills it from the same profile and
stops at the pre-submit diff:

```sh
bun run ats:verify --virtual \
  --profile ~/.overture/s1-profile.json \
  --job "https://jobs.lever.co/<board>/<posting-id>" \
  --job "https://jobs.ashbyhq.com/<board>/<posting-id>" \
  --job "https://<board>.personio.com/job/<id>"
```

Options are the same as `s1:fill-only`, plus `--family <id>` for a board on the employer's own domain. The report
is `ats-report.json` (and `ats-report.md`) in the output folder, with the field inventory, filled/correct/wrong,
unknown required fields, captcha, submit clicks (must be 0), blocked requests (must be 0) and seconds per posting.
`s1:fill-only` hands any non-Greenhouse URL to this command, so one command covers every family.

Workday and SuccessFactors need a tenant account (§12, P13), so the rehearsal stops at the read: their readers say
the form needs sign-in and never create an account.

## What the owner runs on the laptop

1. **One-time setup.** From the repository root:

   ```sh
   bun install
   bunx camoufox fetch official/159.0-beta.43     # the pinned browser build (~1.3 GB, once)
   ```

2. **Create the profile file** at `~/.overture/s1-profile.json` (outside the repository — real facts never enter
   git). Start from `docs/proofs/s1-profile.example.json` and fill it with your own saved facts. It holds the same
   facts the app stores, the path to your resume PDF, and nothing else. `chmod 600 ~/.overture/s1-profile.json`.

   Country-scoped facts use `key:COUNTRY`, for example `"work_auth:US": "Yes"`.

3. **Pick 3–5 live Greenhouse jobs.** Open each job page and copy the URL
   (`https://job-boards.greenhouse.io/<board>/jobs/<id>`, or the embed URL). Use jobs that are open now and that you
   would genuinely apply to.

4. **Run the rehearsal:**

   ```sh
   bun run s1:fill-only \
     --profile ~/.overture/s1-profile.json \
     --country US \
     --job "https://job-boards.greenhouse.io/<board>/jobs/<id>" \
     --job "https://job-boards.greenhouse.io/<board>/jobs/<id>" \
     --job "https://job-boards.greenhouse.io/<board>/jobs/<id>"
   ```

   Options: `--resume <path>` to override the profile's resume, `--out <dir>` to choose where the report goes
   (default `~/overture-s1-<timestamp>`), `--virtual` only on a headless devbox with Xvfb. `--country` applies to
   every job in one run, so keep a run's jobs in one country (or run twice with a different country).

5. **Record the result** from the printed table and `s1-report.json`:

   - per posting: fields filled, answers correct, wrong, missed, the pre-submit diff outcome, captcha seen,
     submit clicks (must be 0), blocked requests (must be 0), and the time taken;
   - the screenshots in the output folder;
   - anything that needed you: an unknown required question, a missing fact, a captcha.

   The output folder holds screenshots and a report of your real answers, so keep it out of git and delete it when
   you have recorded the result.

   The command exits 0 only when every form filled, the diff is clean (`ok`) and no submit was attempted. A
   non-zero exit is a finding to report, not a failure to hide.

## How the devbox rehearsal differs

- Fake profile (`fixtures/prep/candidate.json` facts) and a fake resume
  (`fixtures/documents/prep-sample-resume.pdf`), never real data.
- No AI: new questions stay unmapped (`mapper: null`), so they show up as missed required fields exactly as
  §8 intends. This keeps the rehearsal at zero model calls.
- `--virtual` runs the real window on Xvfb. Hidden-window behaviour is recorded per form (visibility state,
  focus, timer drift, window position), because a throttled background window is the failure §4.1 warns about.

## What the report means

| Field | Meaning |
|---|---|
| `filled` | Controls the filler wrote, including the resume upload |
| `fields.correct` | Planned answers the pre-submit diff agreed with |
| `fields.wrong` | Answers the live page disagreed with (a filler defect) |
| `fields.missed` | Required controls with no approved answer (an unknown question or a missing fact) |
| `verification.outcome` | `ok` means the diff is empty and Submit would be allowed |
| `verification.captcha` | A visible challenge; the badge every live form shows is not one |
| `guard.submitClicks` / `guard.submitEvents` | Must stay 0 |
| `guard.blockedRequests` | Non-GET requests to a Greenhouse host that were blocked; must stay empty |
| `timing` | Read, fill, verify and total milliseconds |
| `window` | Visibility state, focus, timer drift and window geometry during the fill |

A form with missed required questions is not a filler failure: the app shows those fields empty on the card and
keeps Approve disabled until the person answers them (§8). A *wrong* answer is always a defect.
