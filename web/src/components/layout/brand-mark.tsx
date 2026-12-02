/**
 * The Overture mark (`DESIGN.md` §1): an ink square holding a paper ring, with one orange stroke through it.
 * The orange stroke is the one move the mark makes, and it is always orange.
 * @param props The rendered size in pixels.
 * @param props.size The rendered size in pixels.
 * @returns A decorative SVG; the wordmark beside it carries the name.
 */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg aria-hidden="true" height={size} viewBox="0 0 32 32" width={size}>
      <rect className="fill-foreground" height="32" rx="7" width="32" />
      <circle
        className="stroke-card"
        cx="16"
        cy="16"
        fill="none"
        r="8.5"
        strokeWidth="1.5"
      />
      <line
        className="stroke-signal"
        strokeLinecap="round"
        strokeWidth="1.5"
        x1="16"
        x2="16"
        y1="5.5"
        y2="26.5"
      />
    </svg>
  );
}
