/**
 * The Ember type and spacing tokens for the server-rendered pages, mirrored from `DESIGN.md` §3–§4.
 *
 * The sign-in, account and download pages are self-contained HTML with an inline stylesheet (the strict CSP in
 * `security.ts` allows no external stylesheet), so they cannot read `web/src/styles.css`. This module is the one
 * place their literal sizes live: it emits the same custom properties the stylesheet uses, and every rule in
 * `pages.ts` reads `var(--text-*)` or `var(--space-*)`. `scripts/design-scale-guard.ts` fails the build if a raw
 * size appears in a server stylesheet, so the values below cannot drift back into the pages.
 */

/** One type role from `DESIGN.md` §3: the size, its line height and tracking, and whether it is set in serif. */
export interface TypeToken {
  /** The CSS font-size, at the desktop size `DESIGN.md` §3 gives. */
  readonly size: string;
  /** The line height that belongs to the size, so a page never sets its own. */
  readonly lineHeight: string;
  /** The tracking that belongs to the size, or null when the role carries none. */
  readonly letterSpacing: string | null;
  /** Whether the role is set in the display serif; sans roles inherit the interface face. */
  readonly serif?: true;
}

/** The type roles from `DESIGN.md` §3, in the order the design document lists them. */
export const TYPE_TOKENS = {
  hero: {
    serif: true,
    size: "clamp(44px, 6vw, 88px)",
    lineHeight: "1.06",
    letterSpacing: "-0.02em",
  },
  section: {
    serif: true,
    size: "clamp(32px, 4.2vw, 56px)",
    lineHeight: "1.08",
    letterSpacing: "-0.015em",
  },
  "page-title": {
    serif: true,
    size: "clamp(32px, 3vw, 42px)",
    lineHeight: "1.08",
    letterSpacing: "-0.01em",
  },
  "workspace-title": {
    size: "22px",
    lineHeight: "1.25",
    letterSpacing: "-0.02em",
  },
  "card-title": {
    serif: true,
    size: "clamp(22px, 1.8vw, 26px)",
    lineHeight: "1.2",
    letterSpacing: null,
  },
  "panel-title": {
    size: "15px",
    lineHeight: "1.35",
    letterSpacing: "-0.01em",
  },
  metric: {
    serif: true,
    size: "clamp(40px, 3.5vw, 52px)",
    lineHeight: "1.00",
    letterSpacing: null,
  },
  kpi: {
    size: "24px",
    lineHeight: "1.10",
    letterSpacing: "-0.02em",
  },
  base: {
    size: "16px",
    lineHeight: "1.50",
    letterSpacing: null,
  },
  sm: {
    size: "14px",
    lineHeight: "1.43",
    letterSpacing: null,
  },
  xs: {
    size: "12px",
    lineHeight: "1.33",
    letterSpacing: null,
  },
  eyebrow: {
    size: "11px",
    lineHeight: "1.20",
    letterSpacing: "0.14em",
  },
} as const satisfies Record<string, TypeToken>;

/**
 * The 4px spacing scale from `DESIGN.md` §4, named by its pixel value, with the 2 and 6px optical nudges the
 * design document allows.
 */
export const SPACE_TOKENS = {
  2: "2px",
  4: "4px",
  6: "6px",
  8: "8px",
  12: "12px",
  16: "16px",
  20: "20px",
  24: "24px",
  32: "32px",
  40: "40px",
  48: "48px",
  56: "56px",
  64: "64px",
} as const satisfies Record<number, string>;

/** The two Ember families these pages set: the display serif and the interface sans (`DESIGN.md` §3). */
export const TYPE_FAMILIES = {
  serif: 'ui-serif, Newsreader, "Times New Roman", serif',
  sans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
} as const;

/**
 * The custom properties the pages' stylesheet reads: one `--text-<role>` per type role with its matching
 * `--text-<role>--line-height` and `--text-<role>--letter-spacing`, plus `--space-<px>` for the spacing scale.
 * @returns The declarations, one per line, without the surrounding `:root` block.
 */
export function designTokenCss(): string {
  const declarations = [
    `--serif: ${TYPE_FAMILIES.serif};`,
    `--sans: ${TYPE_FAMILIES.sans};`,
  ];

  for (const [name, token] of Object.entries(TYPE_TOKENS)) {
    declarations.push(
      `--text-${name}: ${token.size};`,
      `--text-${name}--line-height: ${token.lineHeight};`,
      ...(token.letterSpacing === null
        ? []
        : [`--text-${name}--letter-spacing: ${token.letterSpacing};`]),
    );
  }

  for (const [pixels, value] of Object.entries(SPACE_TOKENS)) {
    declarations.push(`--space-${pixels}: ${value};`);
  }

  return declarations.join("\n    ");
}
