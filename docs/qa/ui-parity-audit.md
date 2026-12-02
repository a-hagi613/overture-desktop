# UI parity audit — desktop and phone screens against Overture

Audit for #182, part 2. This is a measurement of the gap only: no screen is changed here. The app shell and sidebar
are owned by the shell port (`worktree ui-shell`) and are out of scope except where a screen cannot be judged
without them.

- Desktop tree: `9fd13ec` (`main`).
- Overture reference: `origin/main` at `0f52307d`. Read files with
  `git -C <overture-checkout> show 0f52307d:<path>`.
- Design contract: `DESIGN.md` (Ember). The spec wins on which screens and words exist; Overture wins on how they
  look and how they are organised (`AGENTS.md`).
- Captures: light theme, 1280×900 and 390×844, full page, against the real engine seeded by
  `tests/e2e/m1-review-seed-cli.ts` (three ready cards, one `needs_you` card, one mid-fill card). `/api/v1/me` is
  answered by a loopback stub with a fake account, except on the sign-in capture, where it answers 401. The phone
  captures use the same fake paired desktop as `tests/e2e/phone-app.e2e.ts`.
- Files live in `design/review/issue-182-audit/`. Overture reference images are named by their repository paths;
  where the pinned PNG is older than the current component, `0f52307d` code decides.
- One GitHub issue per screen, all on **M1 · Approve without sending**.
- Captures taken 2026-12-02. The audit is of `main` at `9fd13ec`; re-check the frame bullets once `ui-shell` lands.

> **Reference note (owner, 2026-12-02).** The Overture authority is `0f52307d` rendered locally through Overture's
> own e2e fixture harness, not the old `design/reference/*` PNGs. See
> `design/review/issue-182/overture-0f52307d-1280-light-expanded.png` and
> `design/review/issue-182/overture-0f52307d-390-light.png` on the `ui-shell` branch. Those rendered PNGs are
> evidence; the `0f52307d` code still wins. Where a per-screen table below names an older PNG, that PNG is marked
> "(older PNG, not the reference)" and does not count; the diff is against the current components.

## Summary

| # | Screen | Desktop route | Overture mapping | Effort | Issue |
|---|---|---|---|---|---|
| 1 | Ready | `web/src/routes/ready.tsx` | `src/web/routes/ready.tsx` + `home.tsx` ready queue | L | [#184](https://github.com/a-hagi613/overture-desktop/issues/184) |
| 2 | Review | `web/src/routes/review.tsx` | `src/web/routes/ready.tsx` approval card/drawer | L | [#185](https://github.com/a-hagi613/overture-desktop/issues/185) |
| 3 | Board | `web/src/routes/board.tsx` | `src/web/routes/board.tsx` (Tracker) + `board-sheet.tsx` | L | [#186](https://github.com/a-hagi613/overture-desktop/issues/186) |
| 4 | Application detail | `web/src/routes/application-detail.tsx` | `src/web/components/board-sheet.tsx` tabs | L | [#187](https://github.com/a-hagi613/overture-desktop/issues/187) |
| 5 | Needs you | `web/src/routes/needs-you.tsx` | `src/web/routes/review.tsx` | L | [#188](https://github.com/a-hagi613/overture-desktop/issues/188) |
| 6 | Health | `web/src/routes/health.tsx` | `src/web/routes/admin/system.tsx` | M | [#189](https://github.com/a-hagi613/overture-desktop/issues/189) |
| 7 | Settings | `web/src/routes/settings.tsx` | `src/web/routes/profile-*.tsx` + settings cards | L | [#190](https://github.com/a-hagi613/overture-desktop/issues/190) |
| 8 | Onboarding | `web/src/routes/onboarding-step.tsx` | `src/web/components/onboarding-shell.tsx` + steps | L | [#191](https://github.com/a-hagi613/overture-desktop/issues/191) |
| 9 | Sign-in | `web/src/components/onboarding/sign-in-step.tsx` | `src/web/components/signin-layout.tsx` | M | [#192](https://github.com/a-hagi613/overture-desktop/issues/192) |
| 10 | Phone Today | `web/src/phone/today-screen.tsx` | `src/web/routes/home.tsx` at 390 | M | [#193](https://github.com/a-hagi613/overture-desktop/issues/193) |
| 11 | Phone lists | `web/src/phone/list-screen.tsx` | `tracker-list-row.tsx`, `review-table-row.tsx` | S | [#194](https://github.com/a-hagi613/overture-desktop/issues/194) |
| 12 | Phone application | `web/src/phone/application-screen.tsx` | `board-sheet.tsx` read-only at 390 | M | [#195](https://github.com/a-hagi613/overture-desktop/issues/195) |
| 13 | Phone Health | `web/src/phone/health-screen.tsx` | `system-runtime-card.tsx` at 390 | S | [#196](https://github.com/a-hagi613/overture-desktop/issues/196) |
| 14 | Phone pairing | `web/src/phone/pair-screen.tsx` | `code-paste-sheet.tsx`/`signin-card.tsx` chrome | S | [#197](https://github.com/a-hagi613/overture-desktop/issues/197) |

Effort: **S** one shared component and copy tweaks, under a day; **M** one screen's composition and a small data
adapter, 1–2 days; **L** a new page model or several Overture components and a data adapter, 3+ days.

## Cross-cutting findings

These explain most per-screen gaps. Porting them once shrinks every S/M estimate.

1. **The shared page header does not exist.** Every desktop screen writes its own `<h1>`; none carries Overture's
   page title treatment, optional lead or actions. `src/web/components/page-header.tsx` is used by Ready, Review,
   Board, the profile pages and Settings. Port it first.
2. **The primitive library is incomplete.** `web/src/components/ui/` has `button`, `card`, `input`, `switch`,
   `sonner`, `cn`. Overture also uses `badge`, `metric-strip`, `panel-empty`, `panel-header`, `panel-list`,
   `segmented-control`, `select`, `textarea`, `tabs`, `tooltip-hint`, `slide-over-drawer`, `status-strip` and
   `combobox`. Most screen ports are blocked on these.
3. **No screen-level empty state.** Desktop prints a muted sentence (`reviewCopy.*.empty`) on a blank page.
   Overture uses `ui/panel-empty.tsx` and the composed `home-caught-up.tsx` / `onboarding-matches-empty.tsx`.
4. **No dark/light screenshot difference in layout;** the palette matches `DESIGN.md`, but spacing and density do
   not: desktop content is capped at 880px (`AppFrame`) while Overture pages use 1200–1440px, and desktop cards use
   12–16px padding where Overture uses 20–24px.
5. **Onboarding and sign-in render inside the app frame.** Overture gives both their own standalone shell. This is
   partly shell work, but the route table (`web/src/app.tsx`) owns it, so it belongs with the onboarding issue.
6. **The 390 layout is a wrapped desktop nav, not a phone layout.** Six nav labels take three rows; Overture uses a
   slim top header and a 64px bottom tab bar. Shell issue, listed here because every 390 capture shows it.
7. **Overture components assume dependencies the desktop does not have:** `@dnd-kit/core` (board drag), `cmdk`
   (search), `recharts` (Home chart), `react-day-picker` (calendar), `@radix-ui/react-collapsible` and
   `@radix-ui/react-dropdown-menu` (profile/account menus). Add them per issue, not in one blob.
8. **The shell port must not be duplicated.** When `ui-shell` lands, re-check the frame-related bullets in each
   issue and drop those already fixed.

### Rules every port must keep

These come from `DESIGN.md` and Overture's shipped components; a visual port must not lose them.

- Sheets are native `<dialog>` elements opened with `showModal()`; Escape and backdrop close, focus moves in and
  returns to the opener (`src/web/lib/use-modal-sheet.ts`). Do not replace them with a div overlay.
- Every card keeps an accessible name (`aria-labelledby`) and every action stays a real `<button>` or `<Link>`.
- The step rail keeps `aria-current="step"`; the active phone tab keeps its current-page state.
- Async result lines keep `aria-live="polite"` or `role="alert"` (sign-in waiting, save failures, diagnostics).
- Touch targets are at least 44px at 390; Overture's buttons already grow at `max-md`.
- Empty states are a composed panel with a heading, one body line and an action when one exists — never a blank page.
- Numbers use tabular-nums; long titles/labels use `min-w-0` plus truncation or wrapping.
- Keep the existing route-level lazy split (`web/src/app.tsx`). Import Overture components directly, not through a
  barrel, and keep the board sheet, Home chart and dialogs in the screen chunk so first paint does not grow.

---

## 1. Ready

**Maps to** Overture `src/web/routes/ready.tsx` ("Ready to send") and the ready band on `src/web/routes/home.tsx`.
It is the same data as Review, shown as a table.

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [ready-1280](../../design/review/issue-182-audit/ready-1280-light.png) | `design/reference/ready/1280-light.png` (older PNG, not the reference) |
| 390 | [ready-390](../../design/review/issue-182-audit/ready-390-light.png) | `design/reference/ready/390-light.png` (older PNG, not the reference) |
| empty | [empty-ready-1280](../../design/review/issue-182-audit/empty-ready-1280-light.png) | `design/reference/home/1280-light.png` (older PNG, not the reference) |

| Area | Desktop (`9fd13ec`) | Overture (`0f52307d`) | Port |
|---|---|---|---|
| Header | Bare `h1`, `web/src/routes/ready.tsx:28` | `PageHeader` with the split serif title and actions (`Send all`) | `components/page-header.tsx` |
| Summary | None | `MetricStrip`: pending, scheduled strip, daily-limit progress (`ready.tsx:166-199,424-433`) | `ui/metric-strip.tsx`, `ready-scheduled-strip.tsx` |
| Cards | Inline company/title rows with a `Review` link, `ready.tsx:34-58` | Company avatar, serif role, place, match, resume chip, answer count, source-tagged answers, cover-letter preview, Send/Skip (`ready-table.tsx`, `ready-table-row.tsx`) | `ready-table*.tsx`, `ready-status.tsx`, `ready-source-tag.tsx`, `company-avatar.tsx` |
| Detail | None | `ready-inspect-drawer.tsx` + `ready-answers-panel.tsx` + `ready-answer-editor.tsx` | same |
| Empty | One sentence, `reviewCopy.ready.empty` | Composed empty panel / caught-up surface | `ui/panel-empty.tsx`, `home-caught-up.tsx` |
| Density | 880px column, 12px row padding, 3 flat rows | 1200px, cards with 16px padding and 12px gaps | `ds.ts`, `ui/card.tsx` |
| Actions | Only "Review" | Send, Skip, inspect, edit | `ready-confirm-dialog.tsx` |
| Ordering | Engine order | Score order, scheduled cards below | `ready.tsx` |

**Effort: L.** The summary data exists, but the full Overture card needs a detail/answer fetch per row and a send
path. If the spec makes Review the only queue entry, consider folding Ready into it instead of porting two approval
surfaces.

**Copyable almost as is:** `page-header.tsx`, `metric-strip.tsx`, `company-avatar.tsx`, `ui/card.tsx`,
`ui/badge.tsx`, `ui/panel-empty.tsx`.

## 2. Review

**Maps to** Overture Ready's expanded card, inspect drawer and confirmation. It does not map to Overture Review
(that is Needs you).

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [review-1280](../../design/review/issue-182-audit/review-1280-light.png) | `design/reference/ready/1280-light.png` (older PNG, not the reference) |
| 390 | [review-390](../../design/review/issue-182-audit/review-390-light.png) | `design/reference/ready/390-light.png` (older PNG, not the reference) |
| empty | [empty-review-1280](../../design/review/issue-182-audit/empty-review-1280-light.png) | `design/reference/home/1280-light.png` (older PNG, not the reference) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Header | Sans 22px `h1` + shortcut hint, `web/src/routes/review.tsx:129-134` | `PageHeader` with title and actions, metric strip below | `page-header.tsx`, `metric-strip.tsx` |
| Card | One long form: knockout boxes, attention group, key fields, three `<details>`, four buttons (`components/review/review-card.tsx`) | Compact receipt card; expandable answer panel in a drawer | `ready-table-row.tsx` expanded or `ready-inspect-drawer.tsx` |
| Answers | Raw rows, all open sections stacked; no source tags | Source-tagged rows (fact/resume/review), answer editor, visible provenance | `ready-answers-panel.tsx`, `ready-answer-editor.tsx`, `ready-source-tag.tsx` |
| Score/identity | Small company mark, title, place, score | Company avatar, serif role, match score, resume chip | `company-avatar.tsx`, `ui/badge.tsx` |
| Confirm | Approve is immediate | `ready-confirm-dialog.tsx` shows what will be sent | same |
| Actions | Approve/Edit/Reject/Later | Send/Skip, with the inspect drawer for edits | `ready-status.tsx` |
| Empty | Sentence plus the shortcut hint | Composed empty surface | `ui/panel-empty.tsx` |
| Size | 880px; 390 capture is 1,945px tall | Card ~560px inside a 1200px page; queue context stays visible | `ds.ts` |

**Effort: L.** Behaviour and tests exist (`tests/e2e/m1-review-approve.e2e.ts`); the composition, provenance and
confirmation are the work.

**Copyable almost as is:** `page-header.tsx`, `metric-strip.tsx`, `ready-confirm-dialog.tsx`,
`ready-source-tag.tsx`, `company-avatar.tsx`, `ui/panel-empty.tsx`.

## 3. Board

**Maps to** Overture `src/web/routes/board.tsx` ("Your Board", the Application Tracker) and `board-sheet.tsx`.

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [board-1280](../../design/review/issue-182-audit/board-1280-light.png) | `design/reference/board/1280-light.png` (older PNG, not the reference) |
| 390 | [board-390](../../design/review/issue-182-audit/board-390-light.png) | `design/reference/board/390-light.png` (older PNG, not the reference) |
| empty | [empty-board-1280](../../design/review/issue-182-audit/empty-board-1280-light.png) | `design/reference/home-paused/1280-light.png` (older PNG, not the reference) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Lanes | Six fixed lanes in a horizontal scroller, `web/src/routes/board.tsx:46-56`; only four are visible at 1280 (Submitting and Submitted are cut off) | Three readable lanes (Queue, Applied, Interviews) + Closed behind a toggle; list view at 390 | `tracker-column.tsx`, `src/web/lib/tracker-lanes.ts` |
| Lane chrome | Border + `h2` count | Stage dot, coloured top rule, mono count, internal scroll, drop state, "open Ready/Review" link | `tracker-column.tsx` |
| Cards | Company + title link, optional reason, `components/board/board-lane.tsx:45-61` | Avatar, serif role, place, age, match, status pill, next-send/salary line, drag handle | `tracker-card.tsx`, `company-avatar.tsx` |
| Drag | None | Pointer/touch/keyboard drag with overlay and undo | `tracker-overlay-card.tsx` + `@dnd-kit/core` |
| Detail | Navigates to a page | `BoardSheet` over the board with four tabs | `board-sheet.tsx` |
| Header | Bare `h1` + Live/offline, `board.tsx:33-39` | `PageHeader` with title and actions (Send all, Show closed, Board/List switch), plan banner and live band | `page-header.tsx`, `ui/segmented-control.tsx` |
| Mobile | Same six-lane scroller | Lane tabs, card stack, bottom sheet | `tracker-mobile-tab.tsx` |
| Empty | Sentence above six empty lanes | Composed empty surface | `ui/panel-empty.tsx` |

**Effort: L.** Needs a lane model change, a sheet, a card component and a drag dependency.

**Copyable almost as is:** `page-header.tsx`, `tracker-column.tsx`, `tracker-card.tsx`,
`tracker-list-row.tsx`, `company-avatar.tsx`, `ui/segmented-control.tsx`, `ui/badge.tsx`.

## 4. Application detail

**Maps to** Overture `board-sheet.tsx` and its Timeline / Answers / Cover letter & resume / Proof tabs. Overture
has no Live view; that panel is desktop-only and should borrow the sheet chrome.

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [application-ready-1280](../../design/review/issue-182-audit/application-ready-1280-light.png) | `design/reference/board/1280-light.png` (older PNG, not the reference; open sheet) |
| 390 | [application-ready-390](../../design/review/issue-182-audit/application-ready-390-light.png) | `design/reference/board/390-light.png` (older PNG, not the reference) |
| live | [application-filling-1280](../../design/review/issue-182-audit/application-filling-1280-light.png) | none (desktop-only) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Shell | Standalone page, `web/src/routes/application-detail.tsx:33-94` | 500px side sheet over the board, application number, prev/next/close | `board-sheet.tsx`, `board-sheet-header.tsx` |
| Header | Back link, muted company, sans 22px title, raw state | Serif role, company, place/salary/match/status pills, actions | `board-sheet-header.tsx`, `board-sheet-pills.tsx`, `board-sheet-actions.tsx` |
| Tabs | None; three stacked sections | Tab set with URL/ARIA panels | `ui/tabs.tsx`, `board-sheet.tsx` tab list |
| Controls | Back link only | Prev/next/close bar with a position label | `board-sheet-navigation.tsx` |
| Timeline | Bordered boxes, raw ISO + raw event kind, `application-detail.tsx:55-75` | Rail with dots, human labels, summaries, relative times | `board-timeline.tsx`, `board-trace-row.tsx` |
| Answers | Absent | Provenance rows, answer values, file-as-sent | `board-answers.tsx`, `board-facts-trace.tsx`, `board-file-as-sent.tsx` |
| Live view | Card at the bottom, `components/live-view/live-view-panel.tsx` | No equivalent; use sheet body + actions | restyle with sheet tokens |
| Empty | Sentences for empty timeline/dossier | `panel-empty` in each tab | `ui/panel-empty.tsx` |

**Effort: L.**

**Copyable almost as is:** `board-sheet-header.tsx`, `board-sheet-pills.tsx`, `board-timeline.tsx`,
`board-trace-row.tsx`, `ui/tabs.tsx`, `company-avatar.tsx`.

## 5. Needs you

**Maps to** Overture `src/web/routes/review.tsx` ("Your Review"): questions grouped by category, ranked by jobs
unlocked, answered in a drawer. This is the one screen where Overture's "Review" name means the desktop "Needs you".

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [needs-you-1280](../../design/review/issue-182-audit/needs-you-1280-light.png) | `design/reference/review/1280-light.png` (older PNG, not the reference) |
| 390 | [needs-you-390](../../design/review/issue-182-audit/needs-you-390-light.png) | `design/reference/review/390-light.png` (older PNG, not the reference) |
| empty | [empty-needs-you-1280](../../design/review/issue-182-audit/empty-needs-you-1280-light.png) | `design/reference/notifications/empty-1280-light.png` (older PNG, not the reference) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Model | Flat `needs_you` applications, `web/src/routes/needs-you.tsx:33-55` | Open questions grouped by category, ranked by jobs unlocked | `review-table.tsx`, `review-table-row.tsx`, `src/lib/review-api.ts` |
| Header/metrics | Bare `h1` | `PageHeader` + `MetricStrip` (open, blocked, answered progress) | `page-header.tsx`, `metric-strip.tsx` |
| Filters | None | Category pills (`All`, Availability, Experience, …) | `review-filters.tsx`, `ui/segmented-control.tsx` |
| Card | Company, title, red reason, Resume/Reject/Close, `components/needs-you/needs-you-item.tsx:44-95` | Question, category, company chips, jobs unlocked, affected-app count, Needs you pill | `review-table-row.tsx`, `company-avatar.tsx`, `ui/badge.tsx` |
| Answer | Inline input for value reasons; no fact reuse | Drawer with closest saved fact, answer editor, Save/Dismiss, affected apps | `review-answer-drawer.tsx`, `review-answer.tsx`, `review-affected-apps.tsx` |
| Selection | None | URL-owned `?question=` + filters, keyboard step | `review.tsx` |
| Empty | Sentence | Composed empty | `ui/panel-empty.tsx` |

**Effort: L.** The engine gives per-application reasons, not grouped questions; either derive a question model or
keep the list but adopt the review workspace chrome. The spec decides whether non-question reasons stay here.

**Copyable almost as is:** `page-header.tsx`, `review-filters.tsx`, `review-table.tsx`, `review-table-row.tsx`,
`review-answer.tsx`, `review-affected-apps.tsx`, `ui/metric-strip.tsx`, `ui/panel-empty.tsx`.

## 6. Health

**Maps to** Overture admin System health (`src/web/routes/admin/system.tsx`), with `mail-health.tsx` as the row/table
pattern.

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [health-1280](../../design/review/issue-182-audit/health-1280-light.png) | `design/review/514/system-1280-light.png` (older PNG, not the reference) |
| 390 | [health-390](../../design/review/issue-182-audit/health-390-light.png) | `design/review/514/system-390-light.png` (older PNG, not the reference) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Header | Bare `h1` | Eyebrow, "System health", lede | `admin/page-heading.tsx` |
| Sections | Two cards, 2-col `<dl>`, `web/src/routes/health.tsx:58-120` | Runtime and backups, integrations, databases/storage, live checks | `system-runtime-card.tsx`, `system-databases-card.tsx`, `system-live-checks-card.tsx` |
| Values | Raw strings, duplicated "Engine" heading/row | Pills (ok/warn/neutral), mono values, units, stat blocks | `system-pill.tsx`, `system-stat.tsx`, `system-field.tsx` |
| Actions | Diagnostics button in a plain card | Grouped action rows with descriptions and results | `system-*.tsx` |
| Empty | Copy admits missing metrics | Section cards with "not configured"/neutral states | `system-pill.tsx` |

**Effort: M.** One static report; the Overture cards are mostly presentational. Real work is mapping
`HealthResponse` and deciding whether the richer live-check contract is in scope.

**Copyable almost as is:** `system-stat.tsx`, `system-field.tsx`, `system-pill.tsx`,
`system-runtime-card.tsx`, `system-databases-card.tsx`, `system-live-checks-card.tsx`, `page-heading.tsx`.

## 7. Settings

**Maps to** Overture's Profile pages and settings cards (see the issue for the section-by-section map).

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [settings-1280](../../design/review/issue-182-audit/settings-1280-light.png) | `design/reference/settings/1280-light.png`, `design/reference/profile/1280-light.png` (older PNG, not the reference) |
| 390 | [settings-390](../../design/review/issue-182-audit/settings-390-light.png) | `design/reference/settings/390-light.png`, `design/reference/profile/390-light.png` (older PNG, not the reference) |
| details | [settings-details-1280](../../design/review/issue-182-audit/settings-details-1280-light.png) | `design/reference/profile/1280-light.png` (Your facts) |
| preferences | [settings-preferences-1280](../../design/review/issue-182-audit/settings-preferences-1280-light.png) | `design/reference/profile/1280-light.png` (Your targets) |
| account | [settings-account-1280](../../design/review/issue-182-audit/settings-account-1280-light.png) | `design/reference/settings/1280-light.png` (Account and sign-in) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Structure | One page, nine in-page chip links, every section mounted (`web/src/components/settings/settings-nav.tsx:8-45`, `settings-sections.tsx:20-64`) | Separate Profile pages with `PageHeader` and 2-column card grids | `profile-*.tsx`, `page-header.tsx` |
| Page header | Sans 22px "Settings" | Split serif/italic title, optional lead and actions | `page-header.tsx` |
| Mobile | 390 capture is 7,968px tall in one column | Section cards/groups, collapsible lists | `#159`, `ui/segmented-control.tsx` |
| Facts | Source chips + edit rows (`facts-section.tsx`) | Tier pills, usage counts, read-only rows, address block | `facts-section.tsx`, `address-section.tsx` |
| Preferences | Onboarding form in a card, 20 roles expanded | Targets card: role chips, live count, segmented work mode/seniority, salary floor | `targets-section.tsx`, `skip-section.tsx` |
| Account | Name, plan, usage, Sign out | Pacing, sessions, support access, legal, notifications, calendar, time/language, danger zone | `account-*.tsx`, `settings-*.tsx`, `time-language-section.tsx` |
| Limits | Small form | Pacing card with meter and explanations | `account-pacing-card.tsx` |
| Mail/phone | Small working cards | Forwarding/apply-email cards with read-only rows | `settings-forwarding-card.tsx`, `settings-apply-email-card.tsx` |
| Resume/recovery | Recovery fields; no resume view | Resume + cover-letter template page, danger zone export/delete | `resume-section.tsx`, `account-legal-card.tsx` |

**Effort: L.** Nine sections, five Overture cards with no counterpart, and a page-model decision (Profile routes vs
one Settings route).

**Copyable almost as is:** `facts-section.tsx`, `address-section.tsx`, `account-pacing-card.tsx`,
`account-sessions-card.tsx`, `account-support-access-card.tsx`, `account-legal-card.tsx`,
`settings-notifications.tsx`, `time-language-section.tsx`, `resume-section.tsx`.

## 8. Onboarding

**Maps to** Overture `onboarding-shell.tsx`, `onboarding-step-header.tsx`, `onboarding-step-rail.tsx` and the step
bodies.

| Evidence | Desktop | Overture |
|---|---|---|
| resume 1280 | [onboarding-resume-1280](../../design/review/issue-182-audit/onboarding-resume-1280-light.png) | `design/reference/onboarding-resume/1280-light.png` (older PNG, not the reference) |
| resume 390 | [onboarding-resume-390](../../design/review/issue-182-audit/onboarding-resume-390-light.png) | `design/reference/onboarding-resume/390-light.png` (older PNG, not the reference) |
| gaps | [onboarding-gaps-1280](../../design/review/issue-182-audit/onboarding-gaps-1280-light.png) | `design/reference/onboarding-questions/1280-light.png` (older PNG, not the reference) |
| preferences | [onboarding-preferences-1280](../../design/review/issue-182-audit/onboarding-preferences-1280-light.png) | `design/reference/onboarding-targets/1280-light.png` (older PNG, not the reference) |
| plan | [onboarding-plan-1280](../../design/review/issue-182-audit/onboarding-plan-1280-light.png) | `design/reference/onb-trial/1280-light.png` (older PNG, not the reference) |
| matches | [onboarding-matches-1280](../../design/review/issue-182-audit/onboarding-matches-1280-light.png) | `design/reference/onboarding-questions/1280-light.png` (older PNG, not the reference) |
| recovery | [onboarding-recovery-1280](../../design/review/issue-182-audit/onboarding-recovery-1280-light.png) | `design/reference/settings-delete/1280-light.png` (older PNG, not the reference) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Frame | App sidebar + top nav on every step (`web/src/app.tsx` wraps all routes) | Standalone shell: 56px brand/theme/sign-out header, grain backdrop, no sidebar | `onboarding-shell.tsx`, `onboarding-step-header.tsx`, `backdrop.tsx` |
| Step rail | Six text pills, wrapping (`components/onboarding/onboarding-shell.tsx:38-65`) | Four card-like steps with check marks, active signal border, mobile progress bar; the `md:grid-cols-3` rail wraps the fourth | `onboarding-step-rail.tsx` |
| Step set | Sign in, Resume, Fill the gaps, Preferences, Plan, Matches | Sign in (separate `/signin`), then a four-step rail: Resume, Fill the gaps, Preferences, Matches; plan/trial last | align to spec |
| Step body | One generic 22px sans title + lede + card | Serif title, step-specific card, Back/Continue footer in the card | `onboarding-*.tsx` |
| Resume | Plain upload + line list | PDF tile with page count/size, unchanged confirmation, replace/download | `onboarding-resume-card.tsx`, `pdf-preview.tsx` |
| Facts | 2-col label/input grid, "Prefer not to say" buttons | Grouped facts with source/confidence and chips | `onboarding-questions` components |
| Preferences | Expanded 20-role checklist | Role chips, locations, segmented work mode/seniority/employment, live count | `onboarding-targets-*.tsx` |
| Plan/matches | Plain Continue + small list | Trial card/modal, blurred match cards, empty state | `onboarding-trial-modal.tsx`, `onboarding-matches-*.tsx` |

**Effort: L.**

**Copyable almost as is:** `onboarding-step-header.tsx`, `onboarding-step-rail.tsx`,
`onboarding-resume-card.tsx`, `onboarding-matches-card.tsx`, `onboarding-trial-modal.tsx`, `pdf-preview.tsx`,
`backdrop.tsx`.

## 9. Sign-in

**Maps to** Overture `signin-layout.tsx`, `signin-card.tsx`, `signin-form.tsx`, `signin-story.tsx`.

| Evidence | Desktop | Overture |
|---|---|---|
| 1280 | [sign-in-1280](../../design/review/issue-182-audit/sign-in-1280-light.png) | `design/reference/signin/1280-light-sign-in.png` (older PNG, not the reference) |
| 390 | [sign-in-390](../../design/review/issue-182-audit/sign-in-390-light.png) | `design/reference/signin/390-light-sign-in.png` (older PNG, not the reference) |

| Area | Desktop | Overture | Port |
|---|---|---|---|
| Layout | One card inside the app frame + onboarding pills, `components/onboarding/sign-in-step.tsx:64-119` | Split screen: story left, sign-in card right, Back/theme top bar, legal footer | `signin-layout.tsx`, `signin-story.tsx` |
| Identity | Small serif card title | "Sign in to Overture" at 28–32px with lede | `signin-card.tsx` |
| Providers | Google only | Google, LinkedIn, email magic link (invite-only) | `signin-form.tsx`; keep the spec's system-browser flow |
| States | Bare `<output>` waiting; waitlist card | Designed magic-sent/refused/suspended cards | `signin-card.tsx` states |
| Chrome | App sidebar visible | Standalone shell | same as Onboarding |

**Effort: M.**

**Copyable almost as is:** `signin-layout.tsx`, `signin-story.tsx`, `signin-card.tsx`, `signin-styles.ts`,
`google-mark.tsx`, `linkedin-mark.tsx`.

## 10. Phone Today

**Maps to** Overture Home at 390 (no Overture phone route exists).

| Evidence | Phone app | Overture |
|---|---|---|
| 1280 | [phone-today-1280](../../design/review/issue-182-audit/phone-today-1280-light.png) | `design/review/issue-182/overture-0f52307d-1280-light-expanded.png` (ui-shell branch, fresh render) |
| 390 | [phone-today-390](../../design/review/issue-182-audit/phone-today-390-light.png) | `design/review/issue-182/overture-0f52307d-390-light.png` (ui-shell branch, fresh render) |

| Area | Phone app | Overture (fresh `0f52307d` render) | Port |
|---|---|---|---|
| Header | "Today" sans `h1`, brand bar | Slim top header ("Home", search, notifications, profile) and a greeting + date line in the body | `mobile-top-header.tsx`, `page-header` scale |
| Numbers | 2×2 bare counts (`counts-grid.tsx`) | No KPI grid on the current Home; the actionable summary is the sending band | replace with the band below |
| Sending band | Absent | "Application sending · Active", "Sends right after you approve", 7 of 10 progress and Pause | `home-control-band.tsx` |
| Matches | Absent | "New matches" card with count, empty state and Open Matches | `home-ready-card.tsx`/matches card |
| Caught up | Absent | "All caught up" card | `home-caught-up.tsx` |
| Chart | Absent | Applications sent, 7D/30D/90D and Line/Bar, avg/replies/interviews footer | `home-chart.tsx` |
| Usage | Number only | Balance is a sidebar card at 1280; not on the 390 Home body | `usage.tsx` |
| Bottom tabs | Five text tabs | Five icon tabs (Home, Tracker, Ready, Review, Inbox) | shell port |

**Effort: M.** Data exists in `/api/v1/today`; `recharts` is needed only if the chart is ported.

**Copyable almost as is:** `home-control-band.tsx`, `home-caught-up.tsx`, `home-chart.tsx`,
`mobile-top-header.tsx`, `ui/card.tsx`, `ui/badge.tsx`.

## 11. Phone lists

**Maps to** Overture `tracker-list-row.tsx` / `review-table-row.tsx` at 390. The phone is read-only.

| Evidence | Phone app | Overture |
|---|---|---|
| Ready 390 | [phone-ready-390](../../design/review/issue-182-audit/phone-ready-390-light.png) | `design/reference/board/390-light.png` (older PNG, not the reference) |
| Needs you 390 | [phone-needs-you-390](../../design/review/issue-182-audit/phone-needs-you-390-light.png) | `design/reference/review/390-light.png` (older PNG, not the reference) |
| Submitted 390 | [phone-submitted-390](../../design/review/issue-182-audit/phone-submitted-390-light.png) | `design/reference/board/390-light.png` (older PNG, not the reference) |
| Ready 1280 | [phone-ready-1280](../../design/review/issue-182-audit/phone-ready-1280-light.png) | `design/reference/board/1280-light.png` (older PNG, not the reference) |

| Area | Phone app | Overture | Port |
|---|---|---|---|
| Row | Title, company · place, state sentence (`list-screen.tsx:48-90`) | Avatar, role, company, place, match, status pill, chevron | `tracker-list-row.tsx` |
| Header | Bare heading | Eyebrow, count, optional filter | `PageHeader` scale |
| Empty | Sentence | `panel-empty` | `ui/panel-empty.tsx` |
| 1280 | Full-width stack, no max width | — | constrain or 2-column |

**Effort: S.** One shared row component for three routes.

**Copyable almost as is:** `tracker-list-row.tsx`, `ui/badge.tsx`, `company-avatar.tsx`, `ui/panel-empty.tsx`.

## 12. Phone application

**Maps to** Overture `board-sheet.tsx` at 390, read-only and redacted.

| Evidence | Phone app | Overture |
|---|---|---|
| 1280 | [phone-application-1280](../../design/review/issue-182-audit/phone-application-1280-light.png) | `design/reference/board/1280-light.png` (older PNG, not the reference) |
| 390 | [phone-application-390](../../design/review/issue-182-audit/phone-application-390-light.png) | `design/reference/board/390-light.png` (older PNG, not the reference) |

| Area | Phone app | Overture | Port |
|---|---|---|---|
| Header | Role, company · place, `Status: ready` | Application number, serif role, pills, actions | `board-sheet-header.tsx`, `board-sheet-pills.tsx` |
| Tabs | None | Timeline/Answers/Cover/Proof | `ui/tabs.tsx` (tab list in `board-sheet.tsx`) |
| Timeline | Two bordered rows with full dates | Rail with dots, labels, relative time | `board-trace-row.tsx` |
| Read-only | Plain sentence | Status strip/pill | `ui/status-strip.tsx` |

**Effort: M.**

**Copyable almost as is:** `board-trace-row.tsx`, `board-sheet-pills.tsx`, `ui/status-strip.tsx`,
`ui/badge.tsx`.

## 13. Phone Health

**Maps to** Overture System health at 390.

| Evidence | Phone app | Overture |
|---|---|---|
| 1280 | [phone-health-1280](../../design/review/issue-182-audit/phone-health-1280-light.png) | `design/review/514/system-1280-light.png` (older PNG, not the reference) |
| 390 | [phone-health-390](../../design/review/issue-182-audit/phone-health-390-light.png) | `design/review/514/system-390-light.png` (older PNG, not the reference) |

| Area | Phone app | Overture | Port |
|---|---|---|---|
| Values | Label/value rows, raw strings (`health-screen.tsx:12-60`) | Pills, mono values, stat blocks | `system-pill.tsx`, `system-field.tsx` |
| Sections | One card | Runtime/integrations/databases/checks | `system-runtime-card.tsx` |
| Freshness | Absent | Last check/seen line | `system-stat.tsx` |

**Effort: S.**

**Copyable almost as is:** `system-stat.tsx`, `system-field.tsx`, `system-pill.tsx`,
`system-runtime-card.tsx`.

## 14. Phone pairing

**Maps to** no Overture phone screen; use the chrome of `code-paste-sheet.tsx`/`code-paste-header.tsx` and
`signin-card.tsx`.

| Evidence | Phone app | Overture |
|---|---|---|
| 1280 | [phone-pair-1280](../../design/review/issue-182-audit/phone-pair-1280-light.png) | `design/reference/code-paste/1280-light.png` (older PNG, not the reference) |
| 390 | [phone-pair-390](../../design/review/issue-182-audit/phone-pair-390-light.png) | `design/reference/code-paste/390-light.png` (older PNG, not the reference) |

| Area | Phone app | Overture | Port |
|---|---|---|---|
| Chrome | Working card, plain labels (`pair-screen.tsx:46-180`) | Company/title header, status badge, one-line instruction, single input + primary action | `code-paste-sheet.tsx` |
| Compare | `<output>` inside the card | Status badge + a large code/instruction + one primary action | same |
| Paired | Sentence + secondary action | Status pill + clear secondary action | `ui/status-strip.tsx` |
| 1280 | Narrow card floating in a wide page | Phone frame/centered column | constrain |

**Effort: S.** Chrome-only; pairing logic and tests stay.

**Copyable almost as is:** `code-paste-header.tsx`, `signin-card.tsx`, `ui/status-strip.tsx`, `ui/badge.tsx`.
