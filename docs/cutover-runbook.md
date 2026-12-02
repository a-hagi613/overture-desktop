# Cut-over runbook: `overture-next` to tryoverture.com

Status: **written, never executed.** Nothing in this document runs until the owner says "cut over" (`docs/SPEC.md`
§4.2, §21 Checkpoint M4). The existing tryoverture.com Worker, its zone and its data are out of scope for every step
below unless a step says otherwise, and no step may change them until the owner's go.

## Purpose

Move the public address from `https://overture-next.<account>.workers.dev` to `https://tryoverture.com` without
touching the live Overture Worker, zone or data. The design keeps the origin as configuration (`PUBLIC_ORIGIN`), so
the switch is a config and route change only.

## Preconditions (all must hold before the owner's go)

1. Checkpoint M4 is met: phone and website are live on workers.dev, and the owner's phone shows live numbers and
   receives a push.
2. `wrangler deploy` of `overture-next` from `main` is green, and `/v1/*` answers on workers.dev.
3. The three VAPID secrets (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) and the Google OAuth redirect
   for the new origin are registered by the owner.
4. The owner has chosen the route: a Worker route on the tryoverture.com zone that points only at `overture-next`.

## Steps (owner executes; the agent only drafts)

1. **Freeze check.** Confirm the live Overture Worker and its routes are unchanged: list its routes, note them, do not
   edit them.
2. **Add the route for `overture-next` only.** Bind `tryoverture.com/next/*` first, not the apex, so the new origin can
   be tested without taking any live traffic.
3. **Smoke test the new route.** `GET /`, `GET /download`, `GET /app`, `POST /v1/relay` upgrade refusal without a
   session. Each must match the workers.dev behaviour.
4. **Point the origin.** Set `PUBLIC_ORIGIN=https://tryoverture.com` for `overture-next`. Redeploy. Confirm
   `GET /desktop/sign-in` builds its redirect from the new origin.
5. **Move the apex route.** Only after step 3 passes, move the apex route from the live Overture Worker to
   `overture-next`. This is the single change that takes live traffic, so the owner approves it by name.
6. **Verify live.** Website claim text, sign-in end to end with a test invite, pairing and push to the owner's phone.

## Rollback

- Before step 5: delete the `tryoverture.com/next/*` route. No traffic was moved.
- After step 5: move the apex route back to the live Overture Worker. The live Worker was never edited, so this
  restores the previous state in one change. Keep the previous route definition recorded before step 5.
- Account data: `overture-next` keeps its own AccountDO and RelayDO. Rolling back the route does not delete them.
  A user who signed in during the window keeps the account on `overture-next`; the owner decides whether to migrate.

## What this runbook never does

- It never edits the existing tryoverture.com Worker's code, secrets, bindings or data.
- It never changes DNS records outside the one route in steps 2 and 5.
- It never deletes `overture-next` resources.
- It never runs a deploy on its own. Every `wrangler` command is typed by the owner.

## Checks the owner runs (read-only, safe at any time)

```sh
wrangler routes list            # the route table, before and after each step
wrangler deployments list --name overture-next
```

## Open items for the owner

- Whether the first live `/v1/*` traffic should be limited to the owner's account until the cut-over is complete.
- The migration plan for accounts created on workers.dev during the window (the spec leaves this to the owner).
