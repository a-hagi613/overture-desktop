# Overture

Overture finds jobs that match your preferences, prepares truthful applications, and shows them to you one card at
a time. When you approve one, it fills and submits the application for you in a hidden browser on your own
computer, at a human pace.

- **Your job search lives on your computer.** Our server stores your account and plan, never your resume, answers
  or applications. AI requests are processed by Anthropic and never stored by us.
- **Nothing is sent without your approval.** Every application is approved by you, and Overture never invents an
  answer it doesn't know.
- **Desktop app for Windows and macOS**, plus a read-only phone web app to check progress.

> Status: in development, invite-only. The plan and the build order are in [`docs/SPEC.md`](docs/SPEC.md).

## Repository

| Folder | What it is |
|---|---|
| `shell/` | Tauri desktop shell (Rust) |
| `engine/` | Local engine (Bun): search, prep, review, submit |
| `web/` | React UI: desktop app, phone web app, website |
| `server/` | Cloudflare Worker: sign-in, plans, AI pass-through, phone relay |
| `shared/` | Contracts and types shared by all of the above |
| `fixtures/`, `tests/` | Fake-data ATS form fixtures, logic and E2E tests |

## Development

Requires Bun 1.4.5, Rust (stable) and the Tauri v2 prerequisites for your OS.

```sh
bun install
bun run dev          # engine + UI in a browser
bun run tauri dev    # full desktop app
bun run server:dev   # Cloudflare Worker locally
bun run verify       # every check CI runs
```

Contributor and agent rules: [`AGENTS.md`](AGENTS.md).
