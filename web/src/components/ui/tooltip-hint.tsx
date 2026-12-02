import { Content, Portal, Root, Trigger } from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

/**
 * A small label that appears beside an icon-only control, as Overture's sidebar uses it. Needs a `TooltipProvider`
 * above it, which `RootLayout` supplies.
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
    <Root>
      <Trigger asChild>{children}</Trigger>
      <Portal>
        <Content
          className="ov-tooltip-in z-50 rounded-md border border-input bg-card px-2.5 py-1 text-xs font-medium text-foreground shadow-sh"
          side={side}
          sideOffset={8}
        >
          {label}
        </Content>
      </Portal>
    </Root>
  );
}
