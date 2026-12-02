import type { ReactNode } from "react";

import { cn } from "./cn.ts";

export interface CardProps {
  ariaLabelledBy?: string | undefined;
  children: ReactNode;
  className?: string | undefined;
  testId?: string | undefined;
}

/**
 * A card on the paper ground: the one surface a panel of content sits on (`DESIGN.md` §2).
 * @param props The card's content and labels.
 * @param props.ariaLabelledBy The id of the heading that names the card.
 * @param props.children The card's content.
 * @param props.className Extra classes.
 * @param props.testId A test hook.
 * @returns A labelled section.
 */
export function Card({
  ariaLabelledBy,
  children,
  className,
  testId,
}: CardProps) {
  return (
    <section
      aria-labelledby={ariaLabelledBy}
      className={cn(
        "rounded-xl border border-border bg-card text-foreground shadow-sh",
        className,
      )}
      data-testid={testId}
    >
      {children}
    </section>
  );
}
