# UI rules

The order of authority for anything a person sees:

1. `docs/SPEC.md` — product: words, screens, behaviour. The spec wins on what the product is.
2. `DESIGN.md` — look: Ember's palette, the nine typography tokens, components, states, motion. `DESIGN.md` wins on
   how it looks.
3. Installed skills — engineering and UX guardrails (accessibility, composition, motion, React). They inform the
   work; they never override a token, a colour or an identity rule from `DESIGN.md`.

If a guardrail and `DESIGN.md` disagree about look, follow `DESIGN.md` and note the conflict on the issue. If
`DESIGN.md` and `docs/SPEC.md` disagree about product, follow the spec. A rule that is wrong is changed in the spec
and `DESIGN.md` by a wave-end documentation PR, not worked around in a component.

## Components: copy Overture, never roll your own

Overture's web UI is copied, not reimplemented. Read `AGENTS.md` → "UI work" before touching `web/src`.

- `web/src/components/**`, `web/src/components/ui/**`, `web/src/routes/**` and `web/src/styles.css` are Overture
  `0f52307d` files, byte for byte. Copy them (`git -C <overture> show 0f52307d:src/web/<path> > web/src/<path>`); never
  edit one to fit the desktop.
- The desktop-specific code is the data adapters (Overture's `lib/*-api.ts` and friends, same exports and shapes),
  the feature flags in `web/src/lib/desktop-features.ts`, and the listed desktop-only screens. Those screens compose
  only the copied primitives.
- Never hand-roll a button, card, badge, input, tab, switch, dialog, command palette, chart, calendar, table or
  drawer (`DESIGN.md` §3 "Single-source shadcn/ui & 21st.dev component system", §8). No new primitive, variant, CSS
  file, raw colour or inline style. A missing piece is copied from Overture; if Overture has none, ask the orchestrator.
- `scripts/overture-parity-guard.ts` and the `overture/no-raw-design-styles` lint rule turn a violation into a failed
  check. Never weaken them, and never add a path to their allow-lists without the owner.

## Typography and tokens

- Every text element uses one of the nine Ember tokens: `text-hero`, `text-section`, `text-page-title`,
  `text-card-title`, `text-metric`, `text-base`, `text-sm`, `text-xs`, `text-eyebrow`.
- `DESIGN.md` §3 also defines `text-workspace-title`, `text-panel-title` and `text-kpi` for workspace screens; read it
  before choosing a heading size, and never invent a size outside the token set.
- `text-hero` is only the landing hero; `text-section` is only landing and marketing surfaces; `text-page-title` is
  for public marketing, sign-in, legal and consent pages.
- No arbitrary `text-[…px]` or `text-[…rem]`, no un-tokenized Tailwind scale jumps (`text-lg` through `text-9xl`),
  no off-scale spacing, no raw colours. Spacing stays on the 4px scale (`DESIGN.md` §4).

## The scale guard

`scripts/design-scale-guard.ts` is the machine check for the typography and spacing rules, ported from Overture
`0f52307d`. Run it per screen while migrating:

```sh
bun run scripts/design-scale-guard.ts
```

It runs in `bun run verify` (`scripts/verify.ts`, check `design-scale`). A raw size or an off-scale spacing value fails
the gate, so run the guard before you push a UI change. It scans two surfaces: `web/src`, where arbitrary Tailwind
utilities and un-tokenized scale jumps are findings, and `server/src`, where the self-contained pages (`pages.ts`) must
read the custom properties `server/src/design-tokens.ts` mirrors from `DESIGN.md` §3–§4 instead of writing their own
`font-size`, `line-height` or spacing literals.

## Installed skills

The project skills live in `.agents/skills` for OpenCode and `.claude/skills` for Claude Code, installed
project-scoped with `npx skills add` and recorded in `skills-lock.json`. To reinstall or add one:

```sh
npx skills add <owner>/<repo> -s <skill> -a claude-code -a opencode -y --copy
```

Both agents are passed with repeated `-a` flags; comma-separated agent lists are rejected by the CLI.
