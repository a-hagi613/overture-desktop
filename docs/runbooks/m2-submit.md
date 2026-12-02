# M2 — the owner's first real Greenhouse submissions

This is the owner step for package P9. Everything before the click is automatic and tested against fixture
boards; real applications are submitted only from the owner's laptop, never from the devbox or CI (§2 rule 8).

## Before the run (once)

1. Install the latest signed-out installer from the milestone's Desktop build artifacts on the laptop
   (Windows: **More info → Run anyway**; macOS: right-click → **Open**).
2. Sign in with Google; the invite must already be on the account.
3. Confirm Settings → Preferences has the real roles and places, and Settings → **Daily limit** is the intended
   number (never above the plan's cap).
4. Upload the real resume in onboarding/Settings. Submitting uploads the bytes that were uploaded; the dossier
   records the file name and size only in its readable text.
5. Open the engine's Health screen and confirm the browser is ready and the server is reachable.

## The run

1. Approve **one** Greenhouse card. Nothing is sent by the approve action.
2. Leave the app open and plugged in. The engine queues the card, waits for pacing (new company: immediately;
   same ATS as an earlier submit: 180 seconds), fills the form in the hidden browser, re-reads it, and clicks
   Submit itself.
3. If the card moves to **Needs you**:
   - **Captcha** — open the application detail, use **Live view → Take over**, solve the captcha in the page,
     then **Hand back**. The engine waits for you and resumes.
   - **Diff mismatch / missing answer / adapter error** — the engine refused to click because the live form no
     longer matched what you approved. Resolve it on the card, then approve again.
   - **Quota unavailable** — the daily/plan limit or the server refused the claim. Nothing was sent.
4. A submitted card shows **Submitted → Confirmed** and its dossier appears under the application timeline.
5. If it shows **Maybe submitted**, the click may or may not have reached the board. The engine never retries it.
   Check the employer's confirmation email/page, then reject or leave the card; the next app's pacing already
   counts that click.

## What to send back

For the milestone record, attach: the confirmed card's dossier text, one screenshot of the board column, and the
Health screen's per-ATS submitted/confirmed/captcha counts. Do not paste real answers, email addresses or resume
text into GitHub; dossier text contains personal values, so describe it rather than pasting it.
