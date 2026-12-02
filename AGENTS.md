# Agent instructions

Overture is a desktop app (Windows + macOS) that finds jobs, prepares truthful applications, and submits each one
only after the user approves it, from the user's own computer. A small Cloudflare server holds accounts and plans;
a read-only phone web app shows progress. `docs/SPEC.md` is the single source of truth.

## Read first

1. `docs/SPEC.md`: the whole of §1–§6, then the sections your work package names.
2. Your work package issue (one GitHub issue per package, `P0`–`P14`, spec §21).
3. For UI work: `DESIGN.md` (ported from Overture in P6).

The spec beats the code. If the spec is unclear or wrong, stop and ask the orchestrator; do not guess. If reality
forces a change, the orchestrator updates `docs/SPEC.md` in one wave-end PR (feature PRs never edit it).

## Never

- **Never commit anything sensitive.** No real names, emails, phone numbers, addresses, resumes, answers, cover
  letters, tokens, keys, cookies or `.env` files. Fixtures use fake people only. `docs/research/` and any private
  profile folder stay out of git (`.gitignore`). This repo is **public**: assume every commit is read by strangers.
  gitleaks runs in pre-commit and CI; GitHub push protection is on. If something slips, tell the orchestrator at
  once — rewriting history is the owner's call.
- **Never commit host-specific agent config** (machine names, private IPs, tunnel URLs, VNC details, local paths).
  This file must stay generic.
- **Never submit a real application from the devbox** or any server. Real submissions happen only on the owner's
  laptop, run by the owner.
- **Never weaken a check** to get green: no `--no-verify`, no skipped or deleted tests, no lint disables, no lowered
  thresholds. If a rule is wrong, say so; changing it needs the owner.
- **Never invent answers or add auto-approval.** Spec §2 hard rules are tested; breaking one is a blocker.
- **Never touch the existing tryoverture.com Worker, zone or data.** This project deploys only to `overture-next`.

## How work is split

No ticket backlog, no sprints, no ceremony. The build is 15 large work packages (spec §21). One worker owns one
package end to end:

1. Read the spec sections and the Overture source files named for the package (port from Overture `origin/main`
   at `0f52307d`; copy and trim, keep their tests).
2. Build it with tests first (`test-driven-development`), in as many PRs as make sense. Each PR is reviewable on its
   own and leaves `main` green.
3. Run every assigned skill (below), fix every finding, re-run until clean.
4. Watch CI to green; PRs auto-merge (squash) when every required check passes.
5. Report done only when **every** "Done when" item of the package is true, with evidence.

Packages in the same wave run in parallel. Stay inside your package's folders; if you need a change in `/shared`
contracts or another package's code, ask the orchestrator first.

## Skills are mandatory

Every worker invokes, through its skill tool: `code-review-and-quality` + `test-driven-development` + the package
skills in spec §22. "Self-review", "manual review" or "skipped to save time" never counts. If you believe a skill or
a finding does not apply, ask the orchestrator with your reason and wait.

Vendored skills live in `.agents/skills/` (pinned in `skills-lock.json`): `tauri-v2`, `vercel-react-best-practices`,
`web-design-guidelines`. Use `tauri-v2` for anything in `/shell`.

## Checks

- **Local (seconds):** `bun fmt` and the targeted tests for files you changed (`bun test <path>`). Do not run full
  suites, builds or Playwright locally during parallel waves, except a single browser spec with `--workers=1` when
  you are writing it or capturing screenshots.
- **CI is authoritative:** lint, typecheck, logic tests, E2E, gitleaks on Linux; installer build + packaged smoke on
  Windows and macOS. When CI fails, read the **full** failed log (`gh run view <id> --log-failed`), fix every error in
  one commit, push once.
- Tauri desktop testing by agents: Linux debug build under a virtual display with the `dev-mcp` feature and the Tauri
  MCP server; the UI can also be opened in a browser against a seeded engine.

## UI work: copy Overture, never rebuild it

The desktop UI **is** Overture's web UI. Owner rule (2026-12-02): "the exact same component, exact same design system
as the previous Overture application. Literally, just copy the code. Don't reinvent your own stuff."

- **Copy the code, byte for byte.** Overture `origin/main` at `0f52307d`, `src/web/**` (`components/`, `components/ui/`,
  `routes/`, `lib/`, `styles.css`), lives at the same paths under `web/src/`. Copy files with `cp` or `git show`, not by
  retyping, and keep every import, class and variant. A copied file that differs from Overture is a defect.
- **Only the data layer is ours.** Overture's data-access modules (`lib/*-api.ts`, `auth-client.ts`, `identity.ts`,
  `live-events.ts`, `route-guard.ts`) are rewritten to return the same exported names and shapes from the local engine
  or the overture-next server. Pages and components never change to fit the data; the adapter changes.
- **Never hand-roll a component, style or primitive.** Compose every screen, desktop-only ones included (Health, Live
  view, pairing, recovery, the update banner, account panels), from the copied `web/src/components/ui/*` primitives and
  Overture's components. This is `DESIGN.md` §3, "Single-source shadcn/ui & 21st.dev component system", and §8, and
  Overture's ADR 0037. If a primitive is missing, copy Overture's. If Overture has none, ask the orchestrator: a new
  primitive needs the owner.
- **Hide, don't rebuild.** A screen the desktop cannot power yet (Inbox, Calendar, Notifications) is switched off in
  `web/src/lib/desktop-features.ts`. Its Overture code stays untouched.
- **`DESIGN.md` is Overture's file, unchanged.** It stays byte-identical to Overture's; desktop rules live here and in
  `.claude/rules/ui.md`.
- **Enforced as errors:** `scripts/overture-parity-guard.ts` (in `bun run verify`) fails when a copied file differs
  from its Overture hash or a component file appears outside the allow-list. Overture's
  `overture/no-raw-design-styles` lint rule fails on raw colours, inline design styles, extra CSS imports and off-scale
  tokens. Changing the parity manifest or the allow-list needs the owner.
- **Review by code, not only by picture.** Reviewers diff UI files against Overture `0f52307d` before looking at
  screenshots.
- Every changed user flow has a Playwright E2E test walking the real UI from a fresh user (onboarding, review,
  settings, Needs you).
- Attach 390 px and 1280 px screenshots (light + dark) to the PR and run `design:design-critique` on them.

## Pull requests

- Branch from `main`; PR body ends with the Verification block below. CI fails a PR with a missing block, an empty
  verdict or a `not run` line.
- Only one open PR may hold the next migration number in `engine/drizzle/`; later ones renumber on rebase.
- A PR labelled `do-not-auto-merge` waits for the owner. A PR labelled `high-risk` (auth, encryption, submit path,
  server deploy) runs the full E2E suite.
- Regular PRs skip the Windows/macOS `desktop-build` so they stay fast. Label the **final PR of each milestone/batch
  (`M0`, `M1`, `M2`, `M3`, `M4`)** with `desktop-build`: that runs both installers and gates `ci-ok`, so the milestone
  cannot land with a broken installer. To build any branch without a PR, run the **Desktop build** workflow
  (`workflow_dispatch`).
- Always put `Closes #<n>` in package PRs, and confirm that completed GitHub issues close promptly once their package
  lands on `main`.

```
Verification
- package: P<n> — <which "Done when" items this PR completes>
- verify: <CI summary line>
- e2e: <spec files, pass count>
- <skill>: <verdict, findings fixed, findings left with reason>   (one line per skill)
- screenshots: <links>   (UI only)
```

## Commands (created by P0)

`bun fmt` · `bun lint` · `bun check` (typecheck) · `bun test` · `bun run e2e` · `bun run verify` (all, used by CI) ·
`bun run dev` (engine + UI) · `bun run tauri dev` · `bun run server:dev` (`wrangler dev`) · `bun run admin <cmd>`.
