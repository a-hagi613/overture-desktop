import { Root } from "@radix-ui/react-separator";

import { cn } from "./cn.ts";

/**
 * A hairline divider, as Overture draws it.
 * @param props The separator's options.
 * @param props.className Extra classes.
 * @param props.decorative Whether assistive tech should skip it.
 * @param props.orientation Horizontal or vertical.
 * @returns A divider element.
 */
export function Separator({
  className,
  decorative = true,
  orientation = "horizontal",
}: {
  className?: string;
  decorative?: boolean;
  orientation?: "horizontal" | "vertical";
}) {
  return (
    <Root
      className={cn(
        "shrink-0 bg-border",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className,
      )}
      decorative={decorative}
      orientation={orientation}
    />
  );
}
