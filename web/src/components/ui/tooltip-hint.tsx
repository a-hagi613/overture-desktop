import { lazy, Suspense } from "react";
import type { ReactNode } from "react";

const TooltipHintContent = lazy(async () => {
  const module = await import("./tooltip-hint-content.tsx");

  return { default: module.TooltipHintContent };
});

/**
 * A small label that appears beside an icon-only control, as Overture's sidebar uses it. The Radix tooltip loads after
 * first paint; until then the control renders on its own.
 * @param props The hint's options.
 * @param props.children The one element the hint labels.
 * @param props.label The words the hint shows.
 * @param props.side Which edge of the trigger the hint opens on.
 * @returns The trigger with its hint.
 */
export function TooltipHint({
  children,
  label,
  side = "right",
}: {
  children: ReactNode;
  label: string;
  side?: "bottom" | "left" | "right" | "top";
}) {
  return (
    <Suspense fallback={children}>
      <TooltipHintContent label={label} side={side}>
        {children}
      </TooltipHintContent>
    </Suspense>
  );
}
