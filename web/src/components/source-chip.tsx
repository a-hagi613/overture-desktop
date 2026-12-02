import { Badge } from "./ui/badge.tsx";

/**
 * Where an answer came from (Overture `source-chip.tsx`, `0f52307d`).
 * @param props The chip's text and whether it is typed by hand (dashed) or from saved sources (solid).
 * @param props.children The label.
 * @param props.variant `dashed` for typed or guessed answers.
 * @returns The chip.
 */
export function SourceChip(props: {
  children: string;
  variant?: "solid" | "dashed";
}) {
  const dashed = props.variant === "dashed";

  return (
    <Badge
      className={
        dashed
          ? "border-dashed border-muted-foreground text-muted-foreground"
          : ""
      }
      variant={dashed ? "outline" : "secondary"}
    >
      {props.children}
    </Badge>
  );
}
