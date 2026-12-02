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
