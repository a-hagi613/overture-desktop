# M5 billing verification (Stripe test mode)

**Date:** 2 December 2026
**Target:** `overture-next` (`https://overture-next.abdullahi-hagi98.workers.dev`) and a local `wrangler dev` of the same code with the Stripe sandbox key.
**Verdict:** billing works end to end in test mode, but **three bugs broke it in the browser and in the portal**. All three are fixed, merged and deployed: #169 `b9ba66e`, #170 `4919110`, #171 `cd71270`. The live Worker now serves `Referrer-Policy: same-origin`, allows the two Stripe hosts in `form-action`, and answers `400` to an unsigned webhook.

## How it was tested

- **Live Worker:** unauthenticated routes and headers only. The live site is invite-only behind Google sign-in, and no real Google account may be used for this test, so an authenticated live purchase cannot be performed by an agent.
- **Local Worker:** `wrangler dev` of this repository at `01bcaba` plus the three fixes, with:
  - the real Stripe **sandbox** secret key and price ids from the main checkout's `.env` (never printed or committed);
  - a local Google OAuth stand-in (`/o/oauth2/v2/auth`, `/token`, `/userinfo`), the same pattern `tests/e2e/server.test.ts` uses, so a fresh fake account can be created without Google;
  - real signed webhook deliveries: the Stripe CLI (`stripe listen --forward-to http://127.0.0.1:8799/v1/billing/webhook`) created its own temporary test endpoint and forwarded the real events. No existing endpoint was edited or deleted.
- **Browser:** real Chromium through Playwright (`--workers=1`), screenshots at 1280 and 390 in [`m5-screenshots/`](m5-screenshots/).
- **Stripe objects:** all test customers use `m5-…@example.test` addresses. No real money, cards or people.

## Results

| # | Check | Result |
|---|---|---|
| 1 | Plans and prices match Overture and the spec | **PASS** |
| 2 | Fresh account → Checkout → webhook → plan and quota | **PASS** (after #169) |
| 3 | Decline and 3DS cards | **PASS** |
| 4 | Webhook security (signature, window, replay, unknown customer, size) | **PASS** |
| 5 | Cancel / downgrade / payment failure | **PASS** (after #170) |
| 6 | Free plan path without Stripe | **PASS** (after #171) |
| 7 | Unauthenticated and other-account access refused | **PASS** |

### 1. Plans and prices — PASS

`shared/src/plans.ts` matches Overture `0f52307d:src/shared/plans.ts` and §11.2: trial 3 total, week 50 per 7 days at $9.99, month 250 per 30 days at $29.99, daily cap 10.

- The sandbox prices are `$9.99/week` and `$29.99/month` (`price_1UfJOY…` and `price_1UfJOZ…`, fetched with `GET /v1/prices`); `.env` points at the same two ids.
- The local account page offered `Choose Weekly · $9.99` and `Choose Monthly · $29.99` ([trial at 1280](m5-screenshots/account-trial-1280.png), [390](m5-screenshots/account-trial-390.png)).
- Stripe Checkout showed `Subscribe to Overture Week $9.99 per week` and `Subscribe to Overture Month $29.99 per month` ([checkout 1280](m5-screenshots/checkout-week-1280.png), [390](m5-screenshots/checkout-week-390.png)).
- The desktop plan step is covered by `tests/e2e/onboarding-real-engine.e2e.ts` (asserts `$9.99`, `$29.99`, and captures 390/1280 light/dark; committed P15 screenshots [1280](../p15-screenshots/plan-1280-light.png) and [390](../p15-screenshots/plan-390-light.png)). That spec needs a built engine UI bundle, which this worktree does not have, so it was not re-run here; CI runs it.

### 2. Fresh account → Checkout → webhook → plan and quota — PASS (after #169)

Fresh account `m5-shot-…@example.test` (invited with `POST /v1/admin/invite`, trial plan):

1. Browser sign-in → `/account` showed `Trial · 3 applications in total` with both offers.
2. `POST /account/billing/checkout` (the page's own form) → `303` → `https://checkout.stripe.com/…`.
3. Card `4242 4242 4242 4242` → Stripe sent `checkout.session.completed`, `invoice.paid` and `customer.subscription.created`; all three forwarded events answered `200`.
4. Stripe redirected to `/account?billing=success`; the page then showed `Weekly · 50 applications per 7 days` ([1280](m5-screenshots/account-week-paid-1280.png), [390](m5-screenshots/account-week-paid-390.png)).
5. The desktop API agrees: `GET /v1/me` → `plan: "week"`, `limits: {applications: 50, periodDays: 7, dailyCap: 10}`, `usedPeriod: 0`; `GET /v1/billing` → `status: "active"`, `currentPeriodEnd` seven days after the event. `POST /v1/quota/claim` → `200 {"remainingToday":9}` and `release` → `200 {"released":true}`.

Objects: session `cs_test_a0Tr44Bqsee0QMj72IE1yIlLX0L9eYVeHZfDYk4QldT4xSX3N2yEG6mgu9`, customer `cus_VjgxTFZL4ii0EB`, subscription `sub_1UiDZNGhJ7DirGl3YYI6dvVT`, events `evt_1UiDZPGhJ7DirGl3R0XfFyKc` (session), `evt_1UiDZPGhJ7DirGl3LrHlLdaM` (invoice.paid), `evt_1UiDZPGhJ7DirGl3yTKFOEMQ` (subscription.created).

A monthly purchase on a second account also worked: `Monthly · 250 applications per 30 days` ([1280](m5-screenshots/account-month-paid-1280.png)).

**Before #169 this path failed at step 2** — see Findings 1 and 2.

### 3. Decline and 3DS — PASS

- **Decline** (`4000 0000 0000 0341`): Checkout stayed open with `Your card was declined. Try another card.` ([screenshot](m5-screenshots/checkout-decline-1280.png)). `GET /v1/me` stayed `trial` (3 applications, no period), `GET /v1/billing` stayed `plan: "trial"`, `hasCustomer: false`; no subscription was created.
- **3DS** (`4000 0027 6000 3184`): Checkout opened the 3D Secure 2 test page ([screenshot](m5-screenshots/checkout-3ds-challenge-1280.png)); completing it returned to `/account?billing=success`, and the plan became `week` with the same limits as above.

### 4. Webhook security — PASS

All signed requests used the temporary CLI endpoint's secret; all were real JSON bodies signed over the exact bytes.

| Case | Result |
|---|---|
| No signature | `400 {"error":"invalid_signature"}` (local and live) |
| Tampered signature | `400 {"error":"invalid_signature"}` (local and live) |
| Stale timestamp (`t` − 600 s) | `400 {"error":"invalid_signature"}` |
| Duplicate event id (real `invoice.paid` replayed) | `200 {"duplicate":true,"received":true}`; `/v1/billing` unchanged |
| Real event for a customer this app does not know (tryoverture's `cus_Vhu8opR9aCs68z`, event `evt_1UgUKLGhJ7DirGl31RIMINFC`) | `200 {"received":true}`; plan and period unchanged (the event id is recorded once, as §11.2 requires) |
| Body over 1 MB (with and without `Content-Length`) | `413` |
| Live endpoint | `we_1Ui8AL…` → `…/v1/billing/webhook`, enabled, test mode, six event types; no endpoint was modified |

Signature comparison is constant-time over the hex digest; verification happens before any JSON parsing.

### 5. Cancel, downgrade, payment failure — PASS (after #170)

The Customer Portal opens from `POST /v1/billing/portal` (URL host `billing.stripe.com`) and shows the plan, next billing date, `Update subscription` and `Cancel subscription` ([portal](m5-screenshots/portal-1280.png), [cancel review](m5-screenshots/portal-cancel-1280.png)).

- **Downgrade/update:** the portal's update operation (same Stripe subscription update the portal performs) moved the subscription to Monthly. The real `customer.subscription.updated` changed `/v1/billing` to `month`, 250 applications per 30 days, period end 30 days out, `status: "active"`.
- **Cancel:** the portal schedules the end of the period. The real event now stores `cancelAtPeriodEnd: true` and keeps the paid plan until the period end.
- **Ended:** deleting the subscription delivered `customer.subscription.deleted` (`status: "canceled"`); `/v1/billing` returned `trial`, `currentPeriodEnd: null`, `hasCustomer: true`.
- **`invoice.payment_failed`:** `200 {"received":true}` and no immediate change — the plan stays until the period runs out, which is what §11.2 defines ("a period that runs out returns the account to trial"). The spec is silent on a failed renewal beyond that, so no downgrade on the failure itself.

**Before #170 the cancel was invisible** — see Finding 3.

### 6. Free plan without Stripe — PASS (after #171)

A second local Worker with no Stripe variables:

- `GET /v1/billing` (signed in) → `503 {"error":"billing_disabled"}`.
- The account page rendered the trial and `Billing is not set up on this server yet. Weekly (50 applications per 7 days · $9.99) · Monthly (250 applications per 30 days · $29.99).` ([1280](m5-screenshots/account-nostripe-1280.png), [390](m5-screenshots/account-nostripe-390.png)).
- `/v1/me` → `trial`, 3 applications; the checkout form redirected to `/account?billing=unavailable` with nothing charged.
- The desktop plan step's trial-only path is covered by `tests/e2e/onboarding-settings.e2e.ts` (21 passed locally with the same 503).
- The live Worker is fully configured (Worker vars include both sandbox price ids, and its webhook route answers `400` rather than `503` with a bad signature), so #171 does not turn live billing off.

**Before #171 `GET /v1/billing` answered 200** — see Finding 4.

### 7. Unauthenticated and other-account access — PASS

- `GET /v1/billing`, `POST /v1/billing/checkout`, `POST /v1/billing/portal` without a token → `401`; with a bogus bearer token → `401` (local and live).
- `/account` without a session → `302` to `/sign-in`, `cache-control: no-store` (local and live).
- Every billing route derives the account from the bearer token or cookie; no route accepts a target user id. Two accounts with separate tokens saw their own plans only (`week` for one, `month` for the admin-assigned one).
- Admin assignment wins: an admin-set `month` account got `409 plan_active` from Checkout, `409 billing_customer_missing` from the portal, and a signed `invoice.paid` naming that user answered `200` without changing the plan (`admin_locked`).

## Findings fixed in this test

| # | Finding | Impact | Fix |
|---|---|---|---|
| 1 | `Referrer-Policy: no-referrer` makes Chrome send `Origin: null` on the account page's own form POST, and `crossSiteRefusal` answers `403 cross_site_request`. | No billing button on `/account` works in Chrome. | #169: `Referrer-Policy: same-origin` (no referrer to other sites). |
| 2 | CSP `form-action` is applied to the redirect after a form POST, so the `303` to `checkout.stripe.com` / `billing.stripe.com` is blocked (`Sending form data … violates … form-action`). | Checkout, portal and sign-out never leave the account page. | #169: allow both Stripe billing hosts in `form-action`. |
| 3 | Stripe's 2026 API version reports a portal cancellation as `cancel_at = <period end>` with `cancel_at_period_end: false`; the parser read only the boolean. | A cancelled subscription still looked like it would renew. | #170: read both shapes. |
| 4 | Disabled billing answered `200 enabled:false` on `GET /v1/billing`, and a Worker with secrets but no price ids counted as enabled, showing "You are on the top plan this server sells." | §11.2 says every billing route is `503 billing_disabled` when the price ids are absent. | #171: require both price ids and answer 503. |

## Open items

- **Deployed:** the Server deploy for `b9ba66e` and `cd71270` succeeded, and the live headers above are the fixed ones. Live still cannot be walked as an authenticated buyer (see below).
- **#173 (copy only):** an admin-assigned `week`/`month` account still reads "Your plan renews through Stripe. Manage or cancel it in the billing portal." on `/account`, although it has no Stripe subscription. The plan itself is correct; the note in `server/src/pages.ts` does not special-case `assignedBy: "admin"`.
- **Authenticated live check:** not possible without signing in to Google, so the live proof stops at the unauthenticated routes and headers. The local Worker runs the same code with the same sandbox key and real signed deliveries.
- **Not a bug, for the record:** the live endpoint subscribes to six event types and omits `customer.created`/`customer.updated`/`checkout.session.async_payment_succeeded`; customer linking still happens through `checkout.session.completed` and `invoice.paid`, so nothing in §11.2 depends on the missing ones.

## Commands used (secrets read from `.env`, never printed)

```sh
wrangler dev --config server/wrangler.jsonc --port 8799 --var PUBLIC_ORIGIN:http://127.0.0.1:8799 …
stripe listen --api-key "$STRIPE_SECRET_KEY" --forward-to http://127.0.0.1:8799/v1/billing/webhook --events …
curl -X POST http://127.0.0.1:8799/v1/admin/invite -H "authorization: Bearer $ADMIN_TOKEN" …
curl -X POST http://127.0.0.1:8799/v1/billing/webhook -H "stripe-signature: …" …
```

```sh
bun fmt && bun lint && bun check
bun test tests/logic/server-billing.test.ts tests/logic/server-security.test.ts
bun test tests/e2e/server.test.ts -t "billing is 503"
./node_modules/.bin/playwright test --config tests/e2e/playwright.config.ts tests/e2e/onboarding-settings.e2e.ts --workers=1
```
